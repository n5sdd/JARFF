// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Copyright (c) 2026 Stephen Davidson (RadioReference import and channel groups)
// Two Channels tab actions. "Import RadioReference" adds the channels or talkgroups of a RadioReference.com CSV download
// (codeplug/radioref.js) after the ones there; Open File does the same for a file it recognises as one. "Add Channel
// Groups" adds ready-made groups (FRS, GMRS, MURS, NOAA weather, marine, interop, amateur simplex: codeplug/library.js),
// each a zone. Both are one undoable change and list what they left out.

import { rrAccept } from "./rrterms.js";
import { register } from "./extensions.js";
import { radioRefKind, importRadioRef, RadioRefError, talkgroupRows, addTalkgroupContacts } from "../codeplug/radioref.js";
import { siteRows, buildP25System } from "../codeplug/rrsystems.js";
import { NETWORKS, POPULAR, fetchNetwork, parseTalkgroupList } from "../codeplug/networks.js";
import { pickTalkgroups } from "./tgpicker.js";
import { hamTxAllowed } from "./hamtx.js";
import { renumberByZones } from "../codeplug/model.js";
import { gmrsState, gmrsSave, gmrsVerify } from "./hamtx.js";
import { GROUPS, addGroups, groupAvailable, RADIOS, radioIds, radioOf, gmrsCallValid } from "../codeplug/library.js";
import { parse as parseCsv, stringify as stringifyCsv } from "../codeplug/csv.js";

// The radio the codeplug is for: the connected one, else the one last picked in these dialogs (the DM-32UV first)
let lastRadio = "dm32";
const currentRadio = (api) => radioOf(api.radio?.id) || lastRadio;

// A select of the radios, set to the current one; onPick(id) on change
function radioSelect(api, onPick) {
	const { h, t } = api;
	const sel = h("select", { id: "rr-radio" }, ...radioIds.map((id) => h("option", { value: id }, RADIOS[id].name)));
	sel.value = currentRadio(api);
	sel.addEventListener("change", () => {
		lastRadio = sel.value;
		onPick?.(sel.value);
	});
	return { sel, row: h("div", { class: "form-row" }, h("label", { for: "rr-radio" }, t("editor.lib.radio")), sel) };
}

register({
	tableActions(tab, api) {
		if (tab === "zones") {
			return [api.button(api.t("editor.zones.renumber"), () => api.confirmDialog(api.t("editor.zones.renumber_text"), api.t("editor.zones.renumber"), () => {
				api.change(api.t("editor.zones.renumber"), () => renumberByZones(api.model));
				api.say(api.t("editor.zones.renumbered"), "ok");
			}), { quiet: true })];
		}
		if (tab === "contacts") return [api.button(api.t("editor.net.button"), () => networkDialog(api), { quiet: true })];
		if (tab === "systems") {
			const out = [api.button(api.t("editor.rr.sys.from_file"), () => pickFile(api), { quiet: true })];
			const dl = api.button(api.t("editor.rr.sys.from_rr"), () => systemIdDialog(api), { quiet: true });
			dl.classList.add("btn-rr");
			dl.hidden = !rrLive;
			if (rrLive === null) rrStatus().then((ok) => (dl.hidden = !ok));
			return [dl, ...out];
		}
		if (tab !== "channels") return [];
		// The RadioReference download only where the JARFF launcher (jarff.py) serves the editor
		const dl = api.button(api.t("editor.rr.download"), () => downloadDialog(api), { quiet: true });
		dl.classList.add("btn-rr");
		dl.hidden = !rrLive;
		if (rrLive === null) rrStatus().then((ok) => (dl.hidden = !ok));
		return [
			dl,
			api.button(api.t("editor.rr.import"), () => pickFile(api), { quiet: true }),
			api.button(api.t("editor.lib.add"), () => groupsDialog(api), { quiet: true }),
		];
	},

	// Before the generic CSV part: a RadioReference download is added to the codeplug rather than read as a table
	async openText(f, name, api) {
		if (f.kind !== "csv" || (!radioRefKind(f.text) && !siteRows(f.text))) return false;
		importDialog(api, name, f.text);
		return true;
	},
});

// --- RadioReference download (the launcher's /rr/: tools/jarff.py calls the RadioReference web service) ---

let rrLive = null;	// null: not asked yet
let rrSaved = "";	// the user name of a login the launcher keeps ("Remember")
let rrUser = "", rrPass = "";	// for this page's life
async function rr(req) {
	if (req.op !== "status") rrAccept();
	const r = await fetch("/rr/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(req) });
	if (!r.ok) throw new Error(`HTTP ${r.status}`);
	const j = await r.json();
	if (!j.ok) throw new Error(j.error || "RadioReference");
	return j;
}
async function rrStatus() {
	try {
		const s = await rr({ op: "status" });
		rrLive = s.key === true;
		rrSaved = s.saved || "";
	} catch {
		rrLive = false;
	}
	return rrLive;
}

// The login fields, shared by the download dialogs: {nodes, creds()}. A login the launcher keeps fills the user name,
// and the password may stay empty
function loginFields(api) {
	const { h, t } = api;
	const user = h("input", { type: "text", id: "rr-user", value: rrUser || rrSaved, autocomplete: "username", spellcheck: "false" });
	const pass = h("input", { type: "password", id: "rr-pass", value: rrPass, autocomplete: "current-password",
		placeholder: rrSaved ? t("editor.rr.dl.pass_saved") : "" });
	const keep = h("input", { type: "checkbox", id: "rr-keep" });
	keep.checked = !!rrSaved;
	// Forget: offered once Remember is unticked while a login is kept
	const forget = h("button", { type: "button", class: "btn quiet" }, t("editor.rr.dl.forget"));
	const forgetNote = h("span", { class: "small muted" }, t("editor.rr.dl.forget_note"));
	const forgetRow = h("div", { class: "form-row form-inline" }, forget, forgetNote);
	const syncForget = () => (forgetRow.hidden = !rrSaved || keep.checked);
	keep.addEventListener("change", syncForget);
	syncForget();
	forget.addEventListener("click", async () => {
		await rr({ op: "forget" }).catch(() => {});
		rrSaved = "";
		pass.placeholder = "";
		keep.checked = false;
		forgetNote.textContent = t("editor.rr.dl.forgotten");
		forget.hidden = true;
	});
	const creds = () => {
		rrUser = user.value.trim();
		rrPass = pass.value;
		return { username: rrUser, password: rrPass, remember: keep.checked && !!rrPass };
	};
	const nodes = [
		h("div", { class: "form-row" }, h("label", { for: "rr-user" }, t("editor.rr.dl.user")), user),
		h("div", { class: "form-row" }, h("label", { for: "rr-pass" }, t("editor.rr.dl.pass")), pass),
		h("div", { class: "form-row" }, h("label", { class: "check" }, keep, " ", t("editor.rr.dl.keep")),
			h("span", { class: "small muted" }, t("editor.rr.dl.keep_note"))),
		forgetRow,
	];
	return { nodes, creds, keep };
}

// The US states and their FIPS codes, RadioReference's state IDs
const US_STATES = [["AL", 1, "Alabama"], ["AK", 2, "Alaska"], ["AZ", 4, "Arizona"], ["AR", 5, "Arkansas"], ["CA", 6, "California"],
	["CO", 8, "Colorado"], ["CT", 9, "Connecticut"], ["DE", 10, "Delaware"], ["DC", 11, "District of Columbia"], ["FL", 12, "Florida"],
	["GA", 13, "Georgia"], ["HI", 15, "Hawaii"], ["ID", 16, "Idaho"], ["IL", 17, "Illinois"], ["IN", 18, "Indiana"], ["IA", 19, "Iowa"],
	["KS", 20, "Kansas"], ["KY", 21, "Kentucky"], ["LA", 22, "Louisiana"], ["ME", 23, "Maine"], ["MD", 24, "Maryland"],
	["MA", 25, "Massachusetts"], ["MI", 26, "Michigan"], ["MN", 27, "Minnesota"], ["MS", 28, "Mississippi"], ["MO", 29, "Missouri"],
	["MT", 30, "Montana"], ["NE", 31, "Nebraska"], ["NV", 32, "Nevada"], ["NH", 33, "New Hampshire"], ["NJ", 34, "New Jersey"],
	["NM", 35, "New Mexico"], ["NY", 36, "New York"], ["NC", 37, "North Carolina"], ["ND", 38, "North Dakota"], ["OH", 39, "Ohio"],
	["OK", 40, "Oklahoma"], ["OR", 41, "Oregon"], ["PA", 42, "Pennsylvania"], ["RI", 44, "Rhode Island"], ["SC", 45, "South Carolina"],
	["SD", 46, "South Dakota"], ["TN", 47, "Tennessee"], ["TX", 48, "Texas"], ["UT", 49, "Utah"], ["VT", 50, "Vermont"],
	["VA", 51, "Virginia"], ["WA", 53, "Washington"], ["WV", 54, "West Virginia"], ["WI", 55, "Wisconsin"], ["WY", 56, "Wyoming"],
	["PR", 72, "Puerto Rico"]];
let lastWhere = { mode: "zip", zip: "", city: "", st: "TX", ctid: "" };

// Where to look: a ZIP code, a city and state (or a state's county list), or a RadioReference county ID. Returns
// {row, find(creds) -> county | null, onEnter(fn)}; status shows progress and problems
function locationFields(api, status) {
	const { h, t } = api;
	const mode = h("select", { id: "rr-mode" },
		h("option", { value: "zip" }, t("editor.rr.loc.zip")), h("option", { value: "city" }, t("editor.rr.loc.city")),
		h("option", { value: "ctid" }, t("editor.rr.loc.ctid")));
	mode.value = lastWhere.mode;
	const zip = h("input", { type: "text", id: "rr-where", placeholder: "20500", value: lastWhere.zip, style: "width: 7em", inputmode: "numeric" });
	const city = h("input", { type: "text", id: "rr-city", placeholder: t("editor.rr.loc.city_ph"), value: lastWhere.city, style: "width: 12em" });
	const st = h("select", { id: "rr-state" }, ...US_STATES.map(([c, , n]) => h("option", { value: c }, `${c} · ${n}`)));
	st.value = lastWhere.st;
	const ctid = h("input", { type: "text", id: "rr-ctid", value: lastWhere.ctid, style: "width: 7em", inputmode: "numeric" });
	const pick = h("select", { id: "rr-pick" });
	const pickRow = h("div", { class: "form-row form-inline" }, h("label", { for: "rr-pick" }, t("editor.rr.loc.pick")), pick);
	pickRow.hidden = true;
	const parts = { zip: [zip], city: [city, st], ctid: [ctid] };
	const show = () => {
		for (const [k, els] of Object.entries(parts)) els.forEach((e) => (e.hidden = mode.value !== k));
		pickRow.hidden = true;
	};
	mode.addEventListener("change", show);
	show();
	const remember = () => (lastWhere = { mode: mode.value, zip: zip.value.trim(), city: city.value.trim(), st: st.value, ctid: ctid.value.trim() });
	async function find(creds) {
		remember();
		// A county picked from the state's list
		if (mode.value === "city" && !pickRow.hidden && pick.value) {
			pickRow.hidden = true;
			return rr({ op: "county", ctid: Number(pick.value), ...creds });
		}
		if (mode.value === "zip") {
			if (!/^\d{5}$/.test(zip.value.trim())) return (status.textContent = t("editor.rr.loc.zip_bad")), null;
			return rr({ op: "zip", zip: Number(zip.value.trim()), ...creds });
		}
		if (mode.value === "ctid") {
			if (!/^\d{1,6}$/.test(ctid.value.trim())) return (status.textContent = t("editor.rr.dl.where_bad")), null;
			return rr({ op: "county", ctid: Number(ctid.value.trim()), ...creds });
		}
		const stid = US_STATES.find((x) => x[0] === st.value)[1];
		const r = city.value.trim() ? await rr({ op: "city", city: city.value.trim(), state: st.value, stid, ...creds })
			: await rr({ op: "state", stid, ...creds });
		if (r.cats) return r;
		// No city, or its county not matched: the state's counties to pick from
		pick.replaceChildren(...r.counties.map((c) => h("option", { value: String(c.ctid) }, c.name)));
		pickRow.hidden = false;
		status.textContent = city.value.trim() ? t("editor.rr.loc.not_matched", { city: city.value.trim(), guess: r.guess || "?" }) :
			t("editor.rr.loc.pick_help");
		return null;
	}
	const row = h("div", {},
		h("div", { class: "form-row form-inline" }, h("label", { for: "rr-mode" }, t("editor.rr.dl.where")), mode, zip, city, st, ctid),
		pickRow);
	const onEnter = (fn) => [zip, city, ctid].forEach((el) => el.addEventListener("keydown", (e) => {
		if (e.key === "Enter") {
			e.preventDefault();
			fn();
		}
	}));
	return { row, find, onEnter, mode, focus: () => (mode.value === "zip" ? zip : mode.value === "city" ? city : ctid).focus() };
}

function downloadDialog(api) {
	const { h, t } = api;
	const dlg = { el: null };
	const login = loginFields(api);
	const status = h("p", { class: "small" });
	const done = h("p", { class: "small ok-text" });
	const results = h("div", { class: "rr-results rr-tree" });
	const radio = radioSelect(api);
	const where = locationFields(api, status);
	let county = null, places = 0, added = 0;
	const lookup = async () => {
		status.textContent = t("editor.rr.dl.looking");
		results.replaceChildren();
		results._boxes = [];
		try {
			county = await where.find(login.creds());
			if (!county) return;
			if (login.keep.checked) rrSaved = rrUser;
		} catch (e) {
			status.textContent = t("editor.rr.dl.failed", { why: e.message });
			return;
		}
		status.textContent = t("editor.rr.dl.found", { name: county.name, cats: county.cats.length, systems: county.trs.length }) +
			(county.via ? " " + t("editor.rr.loc.via", { county: county.via }) : "");
		const boxes = [];
		// An agency a line: its open arrow and its box together; its own sub-agencies below, two columns. Each
		// sub-agency's arrow opens its channels right there, none checked (v0.4.3)
		const catBlocks = county.cats.map((c) => {
			const allBox = h("input", { type: "checkbox", "aria-label": c.name });
			const syncAll = () => {
				const on = subs.filter((x) => x.b.checked).length, part = subs.some((x) => x.b.indeterminate);
				allBox.checked = on === subs.length;
				allBox.indeterminate = !allBox.checked && (on > 0 || part);
			};
			const subs = c.subcats.map((sc) => {
				const b = h("input", { type: "checkbox" });
				const entry = { b, id: sc.scid, name: `${c.name} - ${sc.name}`.slice(0, 60) };
				boxes.push(entry);
				const chans = inlineChannels(api, entry, () => login.creds(), status, syncAll);
				b.addEventListener("change", () => {
					chans.all(b.checked);
					syncAll();
				});
				return { b, chans, label: sc.name };
			});
			allBox.addEventListener("change", () => subs.forEach((x) => {
				x.b.checked = allBox.checked;
				x.b.indeterminate = false;
				x.chans.all(allBox.checked);
			}));
			if (subs.length === 1) {
				const x = subs[0];
				return h("div", { class: "rr-cat rr-cat-one" },
					h("div", { class: "rr-sub-line" }, x.chans.arrow, h("label", { class: "check" }, x.b, " ", h("strong", {}, c.name),
						c.subcats[0].name !== c.name ? h("span", { class: "small muted" }, ` · ${c.subcats[0].name}`) : "")),
					x.chans.box);
			}
			return h("details", { class: "rr-cat" },
				h("summary", {}, allBox, h("span", {}, c.name), h("span", { class: "small muted" }, ` (${subs.length})`)),
				h("div", { class: "rr-subs" }, ...subs.map((x) => h("div", { class: "rr-sub" },
					h("div", { class: "rr-sub-line" }, x.chans.arrow, h("label", { class: "check" }, x.b, " ", x.label)), x.chans.box))));
		});
		for (const d of catBlocks) d.querySelector("summary input")?.addEventListener("click", (e) => e.stopPropagation());
		// Trunked systems: each opens its own dialog (talkgroups to pick; a P25 system built in Systems)
		const trsRows = county.trs.map((sy) => systemRow(api, sy, county, dlg));
		results.replaceChildren(
			h("p", { class: "small muted" }, t("editor.rr.dl.pick")), ...catBlocks,
			trsRows.length ? h("h4", {}, t("editor.rr.dl.systems")) : "", ...trsRows);
		results._boxes = boxes;
	};
	// The checked agencies' frequencies into the codeplug; true when added
	const addChecked = async () => {
		const all = results._boxes || [];
		// Opened ones give the channels checked in them; a closed one checked gives all of its channels
		const picked = all.filter((x) => x.loaded && x.picked.size);
		const whole = all.filter((x) => !x.loaded && x.b.checked);
		if (!picked.length && !whole.length) {
			status.textContent = t("editor.rr.dl.none");
			return false;
		}
		status.textContent = t("editor.rr.dl.downloading");
		try {
			let head = null;
			const rows = [];
			for (const x of picked) {
				head = head || x.head;
				for (const i of [...x.picked].sort((a, b) => a - b)) rows.push(x.items[i].r);
			}
			if (whole.length) {
				const r = await rr({ op: "freqs", scids: whole.map((x) => x.id), names: Object.fromEntries(whole.map((x) => [x.id, x.name])), ...login.creds() });
				const f = freqRowsOf(r.csv);
				head = head || f.head;
				rows.push(...f.items.map((x) => x.r));
			}
			status.textContent = "";
			const csv = stringifyCsv([head, ...rows]);
			const n = run(api, county.name, csv, { allowHamTx: hamTxAllowed(), radio: radio.sel.value }, { quiet: true });
			places++;
			added += n || 0;
			done.textContent = t("editor.rr.loc.so_far", { places, channels: added });
			return true;
		} catch (e) {
			status.textContent = t("editor.rr.dl.failed", { why: e.message });
			return false;
		}
	};
	// The search's button in the page's red, so it is seen
	const look = api.button(t("editor.rr.dl.lookup"), lookup, { primary: true });
	where.onEnter(lookup);
	// Next: add what is checked here and stay open for another place
	const next = api.button(t("editor.rr.loc.next"), async () => {
		if (!(await addChecked())) return;
		results.replaceChildren();
		results._boxes = [];
		county = null;
		status.textContent = t("editor.rr.loc.next_help");
		where.focus();
	}, { quiet: true });
	const body = [
		h("p", {}, t("editor.rr.dl.lead")),
		...login.nodes,
		h("div", { class: "form-inline" }, where.row, look),
		status, results,
		h("div", { class: "form-row form-inline" }, next, done),
		radio.row,
		h("p", { class: "small muted" }, hamTxAllowed() ? t("editor.rr.ham_on") : t("editor.rr.ham_off")),
	];
	dlg.el = api.dialog(t("editor.rr.dl.title"), body, t("editor.rr.dl.add_freqs"), async (close) => {
		const any = (results._boxes || []).some((x) => x.b.checked || x.picked?.size);
		if (!any && places) return close();
		if (await addChecked()) close();
	});
	dlg.el?.classList?.add("rr-dl-dialog");
}

// --- A sub-agency's channels, opened where it is ticked (v0.4.3) ---

// entry: the sub-agency's box ({ b, id, name }); it gains loaded, items, head and picked. The arrow fetches its
// channels the first time; the table shows RadioReference's columns, none checked unless the box was. A row checks
// with a click anywhere on it; the box shows all, some (a dash) or none
function inlineChannels(api, entry, creds, status, changed) {
	const { h, t } = api;
	entry.loaded = false;
	entry.items = [];
	entry.picked = new Set();
	const box = h("div", { class: "rr-inline", hidden: true });
	let open = false;
	const sync = () => {
		const n = entry.picked.size, all = entry.items.length;
		entry.b.checked = all > 0 && n === all;
		entry.b.indeterminate = n > 0 && n < all;
		changed();
	};
	const draw = () => {
		if (!entry.items.length) {
			box.replaceChildren(h("p", { class: "small muted" }, t("editor.rr.pick.none_shown")));
			return;
		}
		box.replaceChildren(h("table", { class: "rr-freq-table" },
			h("thead", {}, h("tr", {}, h("th", {}, ""), ...["freq", "license", "type", "tone", "alpha", "desc", "mode", "tag"]
				.map((k) => h("th", {}, t("editor.rr.pick.col." + k))))),
			h("tbody", {}, ...entry.items.map((x, i) => {
				const b = h("input", { type: "checkbox", "aria-label": `${x.freq} ${x.alpha}` });
				b.checked = entry.picked.has(i);
				const tr = h("tr", { class: b.checked ? "on" : "" }, h("td", {}, b), h("td", { class: "rr-freq-mhz" }, x.freq),
					h("td", {}, x.lic), h("td", {}, x.type), h("td", {}, x.tone), h("td", {}, h("strong", {}, x.alpha)),
					h("td", {}, x.desc), h("td", {}, x.mode), h("td", {}, x.tag));
				const flip = () => {
					b.checked ? entry.picked.add(i) : entry.picked.delete(i);
					tr.className = b.checked ? "on" : "";
					sync();
				};
				b.addEventListener("change", flip);
				tr.addEventListener("click", (e) => {
					if (e.target === b) return;
					b.checked = !b.checked;
					flip();
				});
				return tr;
			}))));
	};
	const arrow = h("button", { type: "button", class: "rr-tree-arrow", "aria-expanded": "false", "aria-label": t("editor.rr.pick.show", { name: entry.name }),
		title: t("editor.rr.pick.show", { name: entry.name }) }, "▸");
	arrow.addEventListener("click", async () => {
		open = !open;
		arrow.textContent = open ? "▾" : "▸";
		arrow.setAttribute("aria-expanded", String(open));
		box.hidden = !open;
		if (!open || entry.loaded) return;
		box.replaceChildren(h("p", { class: "small muted" }, t("editor.rr.dl.downloading")));
		try {
			const r = await rr({ op: "freqs", scids: [entry.id], names: { [entry.id]: entry.name }, ...creds() });
			const f = freqRowsOf(r.csv);
			entry.items = f.items;
			entry.head = f.head;
			entry.loaded = true;
			// Checked before it was opened: all of it, as the box said
			if (entry.b.checked) entry.items.forEach((_, i) => entry.picked.add(i));
			draw();
			sync();
		} catch (e) {
			box.replaceChildren(h("p", { class: "small warn-text" }, t("editor.rr.dl.failed", { why: e.message })));
		}
	});
	return {
		arrow,
		box,
		all(on) {
			if (!entry.loaded) return;
			entry.picked = new Set(on ? entry.items.map((_, i) => i) : []);
			draw();
			sync();
		},
	};
}

// --- An agency's channels to pick from, before any is added (v0.4) ---

// The rows of RadioReference's frequency CSV as choices, none checked: grouped by agency, each with its own all-box;
// Select all, Select none and Remove checked (takes them off this list). Resolves with the CSV of the rows kept and
// checked, or null when cancelled
export function freqRowsOf(text) {
	const rows = parseCsv(text);
	const head = rows[0] || [];
	const col = (name) => head.findIndex((x) => String(x).trim().toLowerCase() === name);
	const c = { out: col("frequency output"), cat: col("agency/category"), desc: col("description"), alpha: col("alpha tag"),
		tone: col("pl tone"), mode: col("mode"), lic: col("fcc callsign"), type: col("class station use"), tag: col("tag") };
	const cell = (r, i) => (i >= 0 ? String(r[i] ?? "").trim() : "");
	const items = rows.slice(1).filter((r) => r.some((x) => String(x).trim())).map((r) => {
		const cat = cell(r, c.cat) || "-";
		// "Agency - Subcategory" (rrpart's names): the agency, and its group of channels within it
		const cut = cat.indexOf(" - ");
		return { r, freq: cell(r, c.out), cat, agency: cut > 0 ? cat.slice(0, cut) : cat, sub: cut > 0 ? cat.slice(cut + 3) : "",
			alpha: cell(r, c.alpha), desc: cell(r, c.desc), tone: cell(r, c.tone), mode: cell(r, c.mode),
			lic: cell(r, c.lic), type: cell(r, c.type), tag: cell(r, c.tag) };
	});
	return { head, items };
}

// The channels as RadioReference shows them: a table a group, with Frequency, License, Type, Tone, Alpha Tag,
// Description, Mode and Tag. An agency with more than one group opens with its arrow to its groups, each group to its
// channels; none checked at first (v0.4.2)
export function pickFreqs(api, text) {
	const { h, t } = api;
	const { head, items } = freqRowsOf(text);
	if (items.length <= 1) return Promise.resolve(text);
	return new Promise((resolve) => {
		let gone = new Set(), done = false;
		const picked = new Set();
		const open = new Set();
		const agencies = [...new Set(items.map((x) => x.agency))];
		if (agencies.length === 1) open.add("a:" + agencies[0]);
		const tags = [...new Set(items.flatMap((x) => x.tag.split(/,\s*/)).filter(Boolean))].sort();
		const filter = h("input", { type: "search", placeholder: t("editor.rr.pick.filter"), style: "flex: 1; min-width: 14rem" });
		const tagSel = h("select", { "aria-label": t("editor.rr.pick.tag") },
			h("option", { value: "" }, t("editor.rr.pick.all_tags")), ...tags.map((x) => h("option", { value: x }, x)));
		const list = h("div", { class: "rr-results rr-freqs" });
		const count = h("p", { class: "small muted" });
		const shown = () => {
			const q = filter.value.trim().toLowerCase(), tag = tagSel.value;
			return items.map((x, i) => [x, i]).filter(([x, i]) => !gone.has(i) &&
				(!tag || x.tag.split(/,\s*/).includes(tag)) &&
				(!q || `${x.freq} ${x.lic} ${x.type} ${x.alpha} ${x.desc} ${x.cat} ${x.mode} ${x.tone} ${x.tag}`.toLowerCase().includes(q)));
		};
		let go = null;
		const recount = () => {
			count.textContent = t("editor.rr.pick.count", { n: picked.size, of: items.length - gone.size });
			if (go) go.disabled = picked.size === 0;
		};
		// A checkbox for a set of channels: checked when all are, half when some are
		const groupBox = (rows, label) => {
			const b = h("input", { type: "checkbox", "aria-label": label });
			const n = rows.filter(([, i]) => picked.has(i)).length;
			b.checked = rows.length > 0 && n === rows.length;
			b.indeterminate = n > 0 && n < rows.length;
			b.addEventListener("click", (e) => e.stopPropagation());
			b.addEventListener("change", () => {
				for (const [, i] of rows) b.checked ? picked.add(i) : picked.delete(i);
				draw();
			});
			return b;
		};
		const arrow = (key, label) => {
			const isOpen = open.has(key) || !!filter.value.trim() || !!tagSel.value;	// a search shows what it found
			return h("button", { type: "button", class: "rr-tree-arrow", "aria-expanded": String(isOpen), "aria-label": label,
				onclick: () => {
					open.has(key) ? open.delete(key) : open.add(key);
					draw();
				} }, isOpen ? "▾" : "▸");
		};
		const table = (rows) => h("table", { class: "rr-freq-table" },
			h("thead", {}, h("tr", {}, h("th", {}, ""), ...["freq", "license", "type", "tone", "alpha", "desc", "mode", "tag"]
				.map((k) => h("th", {}, t("editor.rr.pick.col." + k))))),
			h("tbody", {}, ...rows.map(([x, i]) => {
				const b = h("input", { type: "checkbox", "aria-label": `${x.freq} ${x.alpha}` });
				b.checked = picked.has(i);
				b.addEventListener("change", () => {
					b.checked ? picked.add(i) : picked.delete(i);
					draw();
				});
				const tr = h("tr", { class: picked.has(i) ? "on" : "" }, h("td", {}, b), h("td", { class: "rr-freq-mhz" }, x.freq),
					h("td", {}, x.lic), h("td", {}, x.type), h("td", {}, x.tone), h("td", {}, h("strong", {}, x.alpha)),
					h("td", {}, x.desc), h("td", {}, x.mode), h("td", {}, x.tag));
				tr.addEventListener("click", (e) => {
					if (e.target === b) return;
					b.checked = !b.checked;
					b.dispatchEvent(new Event("change"));
				});
				return tr;
			})));
		const draw = () => {
			const s = shown();
			const top = list.scrollTop;
			list.replaceChildren(...[...new Set(s.map(([x]) => x.agency))].map((ag) => {
				const mine = s.filter(([x]) => x.agency === ag);
				const subs = [...new Set(mine.map(([x]) => x.sub))];
				const key = "a:" + ag;
				const isOpen = open.has(key) || !!filter.value.trim() || !!tagSel.value;
				const headRow = h("div", { class: "rr-tree-head" }, arrow(key, ag), groupBox(mine, ag), " ",
					h("strong", {}, ag), h("span", { class: "small muted" }, ` (${mine.length})`));
				if (!isOpen) return h("div", { class: "rr-freq-cat" }, headRow);
				// One group: its channels straight under the agency; more: each group with its own arrow
				const body = subs.length <= 1 ? [table(mine)] : subs.map((sub) => {
					const rows = mine.filter(([x]) => x.sub === sub);
					const sk = `s:${ag}\u0000${sub}`;
					const so = open.has(sk) || !!filter.value.trim() || !!tagSel.value;
					return h("div", { class: "rr-tree-sub" },
						h("div", { class: "rr-tree-head" }, arrow(sk, sub), groupBox(rows, sub), " ", h("span", {}, sub || "-"),
							h("span", { class: "small muted" }, ` (${rows.length})`)),
						so ? table(rows) : "");
				});
				return h("div", { class: "rr-freq-cat" }, headRow, ...body);
			}));
			if (!s.length) list.append(h("p", { class: "small muted" }, t("editor.rr.pick.none_shown")));
			list.scrollTop = top;
			recount();
		};
		filter.addEventListener("input", draw);
		tagSel.addEventListener("change", draw);
		const all = api.button(t("editor.rr.pick.all"), () => {
			for (const [, i] of shown()) picked.add(i);
			draw();
		}, { quiet: true });
		const none = api.button(t("editor.rr.pick.none"), () => {
			picked.clear();
			draw();
		}, { quiet: true });
		const remove = api.button(t("editor.rr.pick.remove"), () => {
			for (const i of picked) gone.add(i);
			picked.clear();
			draw();
		}, { quiet: true });
		const restore = api.button(t("editor.rr.pick.restore"), () => {
			gone = new Set();
			draw();
		}, { quiet: true });
		const expand = api.button(t("editor.rr.pick.expand"), () => {
			for (const x of items) {
				open.add("a:" + x.agency);
				open.add(`s:${x.agency}\u0000${x.sub}`);
			}
			draw();
		}, { quiet: true });
		const collapse = api.button(t("editor.rr.pick.collapse"), () => {
			open.clear();
			draw();
		}, { quiet: true });
		const body = [h("p", {}, t("editor.rr.pick.lead", { n: items.length })),
			h("div", { class: "form-inline rr-pick-bar" }, filter, tagSel),
			h("div", { class: "form-inline rr-pick-bar" }, all, none, remove, restore, expand, collapse), count, list];
		const d = api.dialog(t("editor.rr.pick.title"), body, t("editor.rr.pick.add"), (close) => {
			const keep = [...picked].filter((i) => !gone.has(i)).sort((a, b) => a - b).map((i) => items[i].r);
			done = true;
			close();
			resolve(stringifyCsv([head, ...keep]));
		}, () => {
			if (!done) resolve(null);
		});
		go = d.querySelector(".confirm-actions button:last-child");
		d.classList.add("rr-pick-dialog");
		draw();
	});
}

// A trunked system from RadioReference: talkgroups to pick; for P25 the system itself too
// A trunked system's line in a county's list: its name, then a red button that opens its talkgroups (the one place to
// click). The last one opened is marked and brought to the top of the list when its dialog is done
function systemRow(api, sy, county, dlg) {
	const { h, t } = api;
	const row = h("div", { class: "rr-sys" });
	const b = api.button(t("editor.rr.dl.system_open"), () => systemDownload(api, sy.sid, sy.name, county, { parent: dlg, row }), { quiet: true });
	b.classList.add("btn-rr", "rr-open");
	row.append(h("strong", {}, sy.name), sy.type ? h("span", { class: "small muted" }, ` · ${sy.type}`) : "", " ", b);
	return row;
}

async function systemDownload(api, sid, name, county = null, ctx = {}) {
	const { t } = api;
	api.say(t("editor.rr.dl.system_loading", { name }), "ok");
	let sys;
	try {
		sys = await rr({ op: "trs", sid, username: rrUser, password: rrPass });
	} catch (e) {
		api.say(t("editor.rr.dl.failed", { why: e.message }), "bad");
		return;
	}
	systemDialog(api, {
		name: sys.name || name, type: `${sys.type} ${sys.flavor}`.trim(), p25: /project 25|p25|apco/i.test(`${sys.type} ${sys.flavor}`),
		wacn: sys.ids[0]?.wacn || "", sysid: sys.ids[0]?.sysid || "", sites: sys.sites, talkgroups: sys.talkgroups,
		countyId: county ? String(county.ctid) : null, ctx,
	});
}

// The system dialog: talkgroups to pick, and for P25 the sites and the Systems entry with a trunked channel per
// talkgroup. Shared by the download and the CSV files
function systemDialog(api, info) {
	const { h, t, model } = api;
	const build = h("input", { type: "checkbox" });
	build.checked = info.p25 && info.sites.length > 0;
	build.disabled = !info.p25 || !info.sites.length;
	const chans = h("select", {}, h("option", { value: "scan" }, t("editor.rr.sys.ch_scan")),
		h("option", { value: "each" }, t("editor.rr.sys.ch_each")), h("option", { value: "" }, t("editor.rr.sys.ch_none")));
	const sname = h("input", { type: "text", value: (info.name || "").slice(0, 16), maxlength: "16", style: "width: 12em" });
	const wacn = h("input", { type: "text", value: info.wacn || "", maxlength: "5", placeholder: t("editor.rr.sys.any"), style: "width: 6em; text-transform: uppercase" });
	const sysid = h("input", { type: "text", value: info.sysid || "", maxlength: "3", placeholder: t("editor.rr.sys.any"), style: "width: 5em; text-transform: uppercase" });
	// Sites: those in the county looked up first; all when none is
	const local = info.countyId ? info.sites.filter((s) => s.county === info.countyId) : [];
	const siteBoxes = info.sites.map((s) => {
		const b = h("input", { type: "checkbox" });
		b.checked = local.length ? local.includes(s) : true;
		const ctl = s.freqs.filter((f) => f.use).length || s.freqs.length;
		return { s, b, row: h("div", {}, h("label", { class: "check" }, b, " ", `${s.rfss ?? "?"}-${s.site ?? "?"} ${s.name || ""}`,
			h("span", { class: "small muted" }, ` · ${t("editor.rr.sys.controls", { n: ctl })}`))) };
	});
	const extra = [
		h("h4", {}, t("editor.rr.sys.system")),
		h("p", { class: "small muted" }, info.p25 ? t("editor.rr.sys.p25_help") : t("editor.rr.sys.other_help", { type: info.type || "?" })),
		h("label", { class: "check" }, build, " ", t("editor.rr.sys.build")),
		h("div", { class: "form-row" }, h("label", {}, t("editor.rr.sys.name")), sname, h("label", {}, " WACN"), wacn, h("label", {}, " ", t("editor.rr.sys.sysid")), sysid),
		siteBoxes.length ? h("details", { open: siteBoxes.length <= 12 }, h("summary", {}, t("editor.rr.sys.sites", { n: siteBoxes.length })),
			h("div", { class: "rr-results" }, ...siteBoxes.map((x) => x.row))) : "",
		h("div", { class: "form-row form-inline" }, h("label", {}, t("editor.rr.sys.channels")), chans),
	];
	pickTalkgroups(api, {
		title: t("editor.rr.sys.title", { name: info.name }),
		lead: t("editor.rr.sys.lead"),
		items: info.talkgroups,
		room: 0 + (api.model ? Math.max(0, 1024 - model.contacts.length) : null),
		extra,
		okLabel: t("editor.rr.sys.add"),
	}, (sel, close) => {
		close();
		let out = null, err = null;
		api.change(t("editor.rr.sys.undo", { name: info.name }), () => {
			try {
				if (build.checked) {
					out = buildP25System(api.model, { name: sname.value.trim() || info.name, wacn: wacn.value.trim(), sysid: sysid.value.trim(),
						sites: siteBoxes.filter((x) => x.b.checked).map((x) => x.s), talkgroups: sel, channels: chans.value === "each" ? "each" : !!chans.value });
				} else {
					const r = addTalkgroupContacts(api.model, sel);
					out = { contacts: r.added, skippedContacts: r.skipped, full: r.full ? ["contacts"] : [], channels: 0, sites: 0 };
				}
			} catch (e) {
				err = e;
				return false;
			}
		});
		if (err) return api.say(t("editor.rr.sys.failed", { why: err.message }), "bad");
		const msg = [out.sites ? t("editor.rr.sys.made", { sites: out.sites, controls: out.controls }) : "",
			t("editor.rr.sys.contacts", { n: out.contacts, dup: out.skippedContacts }),
			out.channels ? t("editor.rr.sys.chans", { n: out.channels }) : "",
			out.full.length ? t("editor.rr.sys.full", { what: out.full.join(", ") }) : ""].filter(Boolean).join(" ");
		api.say(msg, out.full.length ? "warn" : "ok");
		// What was added, and the way on: back to the list for another system, or done
		const ctx = info.ctx || {};
		const back = () => {
			const row = ctx.row;
			if (!row?.isConnected) return;
			for (const r of row.parentElement.querySelectorAll(".rr-last")) r.classList.remove("rr-last");
			row.classList.add("rr-last");
			row.parentElement.prepend(row);
			row.scrollIntoView({ block: "start" });
		};
		api.dialog(t("editor.rr.sys.added_title", { name: info.name }), [h("p", {}, msg)], ctx.parent?.el ? t("editor.rr.sys.finish") : t("editor.close"),
			(closeMsg) => {
				closeMsg();
				ctx.parent?.el?.close();
			}, back, { cancel: t("editor.rr.sys.continue") });
	});
}

// Systems tab: a RadioReference trunked system found by place (ZIP code, city and state, county), as the Channels
// tab's download finds agencies; or by its system ID, for those who know it
function systemIdDialog(api) {
	const { h, t } = api;
	const dlg = { el: null };
	const login = loginFields(api);
	const status = h("p", { class: "small" });
	const results = h("div", { class: "rr-results rr-tree" });
	const where = locationFields(api, status);
	const lookup = async () => {
		status.textContent = t("editor.rr.dl.looking");
		results.replaceChildren();
		let county;
		try {
			county = await where.find(login.creds());
			if (!county) return;
			if (login.keep.checked) rrSaved = rrUser;
		} catch (e) {
			status.textContent = t("editor.rr.dl.failed", { why: e.message });
			return;
		}
		status.textContent = county.trs.length ? t("editor.rr.sys.found", { name: county.name, n: county.trs.length }) :
			t("editor.rr.sys.none_here", { name: county.name });
		results.replaceChildren(...county.trs.map((sy) => systemRow(api, sy, county, dlg)));
	};
	const look = api.button(t("editor.rr.dl.lookup"), lookup, { primary: true });
	where.onEnter(lookup);
	const sid = h("input", { type: "text", inputmode: "numeric", style: "width: 7em", placeholder: "4718" });
	const byId = api.button(t("editor.rr.sys.open_id"), () => {
		const n = Number(sid.value.trim());
		if (!(n > 0)) return (status.textContent = t("editor.rr.sys.id_bad"));
		login.creds();
		systemDownload(api, n, `System ${n}`, null, { parent: dlg });
	}, { quiet: true });
	dlg.el = api.dialog(t("editor.rr.sys.from_rr"), [
		h("p", {}, t("editor.rr.sys.place_lead")),
		...login.nodes,
		h("div", { class: "form-inline" }, where.row, look),
		status, results,
		h("details", {}, h("summary", { class: "small" }, t("editor.rr.sys.know_id")),
			h("div", { class: "form-row form-inline" }, h("label", {}, t("editor.rr.sys.id")), sid, byId)),
	], null, null, () => {}, { cancel: t("editor.close") });
}

function pickFile(api) {
	const input = document.createElement("input");
	input.type = "file";
	input.accept = ".csv,text/csv";
	input.addEventListener("change", async () => {
		const file = input.files?.[0];
		if (!file) return;
		const text = await file.text();
		if (!radioRefKind(text) && !siteRows(text)) {
			api.say(api.t("editor.rr.err.not_radioref", { name: file.name }), "bad");
			return;
		}
		importDialog(api, file.name, text);
	});
	input.click();
}

// A RadioReference CSV: frequencies straight in; talkgroups picked; a trunked system's sites build the system, with
// a talkgroup file picked next
function importDialog(api, name, text) {
	const { h, t } = api;
	const sites = siteRows(text);
	if (sites) return siteFileDialog(api, name, sites);
	const kind = radioRefKind(text);
	if (kind === "talkgroups") {
		const items = talkgroupRows(text);
		return pickTalkgroups(api, { title: t("editor.rr.title"), lead: t("editor.rr.lead_talkgroups", { name }), items,
			room: Math.max(0, 1024 - api.model.contacts.length) }, (sel, close) => {
			close();
			run(api, name, text, { only: new Set(sel.map((x) => x.id)) });
		});
	}
	const radio = radioSelect(api);
	const body = [h("p", {}, t(`editor.rr.lead_${kind}`, { name })), radio.row, h("p", { class: "small muted" }, t("editor.rr.rx_only")),
		h("p", { class: "small muted" }, hamTxAllowed() ? t("editor.rr.ham_on") : t("editor.rr.ham_off"))];
	api.dialog(t("editor.rr.title"), body, t("editor.rr.go"), (close) => {
		close();
		run(api, name, text, { allowHamTx: hamTxAllowed(), radio: radio.sel.value });
	});
}

// A site file: the system's sites; its talkgroups from a talkgroup file picked next (or none)
function siteFileDialog(api, name, sites) {
	const { h, t } = api;
	const tgFile = h("input", { type: "file", accept: ".csv,text/csv" });
	const body = [h("p", {}, t("editor.rr.sys.site_file", { name, n: sites.length })),
		h("div", { class: "form-row" }, h("label", {}, t("editor.rr.sys.tg_file")), tgFile)];
	api.dialog(t("editor.rr.title"), body, t("editor.rr.go"), async (close) => {
		let tgs = [];
		const f = tgFile.files?.[0];
		if (f) tgs = talkgroupRows(await f.text()) || [];
		close();
		systemDialog(api, { name: name.replace(/\.[^.]*$/, "").slice(0, 16), type: "P25", p25: true, wacn: "", sysid: "", sites, talkgroups: tgs });
	});
}

function run(api, name, text, opts, { quiet = false } = {}) {
	const { t } = api;
	let result = null, error = null;
	api.change(t("editor.rr.undo", { name }), () => {
		try {
			result = importRadioRef(api.model, text, name, opts);
		} catch (e) {
			if (!(e instanceof RadioRefError)) throw e;
			error = e;
			return false;
		}
	});
	if (error) {
		api.say(t(`editor.rr.err.${error.code}`, { name }), "bad");
		if (error.params.notes?.length) report(api, t("editor.rr.report_title", { name }), error.params.notes);
		return;
	}
	const c = result.counts;
	const msg = result.kind === "talkgroups" ? t("editor.rr.imported_tg", { name, contacts: c.contacts }) :
		t("editor.rr.imported_nz", { name, channels: c.channels });
	api.say(msg, result.notes.length ? "warn" : "ok");
	if (result.notes.length && !quiet) report(api, t("editor.rr.report_title", { name }), result.notes);
	return result.counts.channels || 0;
}

// --- DMR network talkgroups (Contacts tab) ---

function networkDialog(api) {
	const { h, t } = api;
	const sel = h("select", {}, ...NETWORKS.map((n) => h("option", { value: n.id }, n.name)), h("option", { value: "file" }, t("editor.net.file")));
	const file = h("input", { type: "file", accept: ".csv,.txt,.json,text/csv,text/plain,application/json" });
	const status = h("p", { class: "small" });
	const fileRow = h("div", { class: "form-row" }, h("label", {}, t("editor.net.file_pick")), file);
	fileRow.hidden = true;
	sel.addEventListener("change", () => (fileRow.hidden = sel.value !== "file"));
	api.dialog(t("editor.net.title"), [h("p", {}, t("editor.net.lead")),
		h("div", { class: "form-row" }, h("label", {}, t("editor.net.network")), sel), fileRow, status], t("editor.net.load"), async (close) => {
		let list;
		const net = NETWORKS.find((n) => n.id === sel.value);
		status.textContent = t("editor.net.loading");
		try {
			if (net) list = await fetchNetwork(net);
			else {
				const f = file.files?.[0];
				if (!f) throw new Error(t("editor.net.no_file"));
				list = parseTalkgroupList(await f.text());
				if (!list.length) throw new Error(t("editor.net.bad_file"));
			}
		} catch (e) {
			status.textContent = t("editor.net.failed", { why: e.message });
			return;
		}
		close();
		const label = net ? net.name : file.files[0].name;
		pickTalkgroups(api, { title: t("editor.net.pick_title", { name: label }), lead: t("editor.net.pick_lead"),
			items: list.map((x) => ({ ...x, cat: "" })), room: Math.max(0, 1024 - api.model.contacts.length),
			popular: net ? POPULAR[net.id] || null : null }, (picked, close2) => {
			close2();
			let r;
			api.change(t("editor.net.undo", { name: label }), () => {
				r = addTalkgroupContacts(api.model, picked);
				if (!r.added) return false;
			});
			api.say(t("editor.net.added", { n: r.added, dup: r.skipped }) + (r.full ? " " + t("editor.rr.sys.full", { what: "contacts" }) : ""), r.full ? "warn" : "ok");
		});
	});
}

function report(api, title, notes) {
	const { h, t } = api;
	api.dialog(title, [
		h("p", {}, t("editor.rr.notes_lead")),
		h("ul", {}, ...notes.map((x) => h("li", {}, t(`editor.rr.note.${x.code}`, { n: x.n })))),
		h("p", { class: "small muted" }, t("editor.rr.undo_hint")),
	], null, null, () => {}, { cancel: t("editor.close") });
}

function groupsDialog(api) {
	const { h, t, model } = api;
	const have = new Set(model.zones.map((z) => z.name));
	const list = h("div", { class: "lib-list" });
	const boxes = new Map();
	const draw = (r) => {
		const keep = new Set([...boxes].filter(([, b]) => b.checked).map(([id]) => id));
		boxes.clear();
		list.replaceChildren(...GROUPS.map((g) => {
			const avail = groupAvailable(g, r);
			const off = avail !== "ok" || have.has(g.zone);
			const box = h("input", { type: "checkbox", value: g.id });
			box.disabled = off;
			box.checked = !off && keep.has(g.id);
			if (!off) boxes.set(g.id, box);
			const why = avail !== "ok" ? t(`editor.lib.why.${avail}`) : have.has(g.zone) ? t("editor.lib.why.present") :
				t(`editor.lib.tx.${g.tx}`, { n: g.channels.length });
			return h("div", {}, h("label", { class: "check lib-row" }, box, " ", h("strong", {}, t(`editor.lib.group.${g.id}`)), " ",
				h("span", { class: "small muted" }, why)));
		}));
	};
	const radio = radioSelect(api, draw);
	// The GMRS call sign from the Radio tab, when given there; one entered here is saved there
	const call = h("input", { type: "text", id: "rr-gmrs", maxlength: "7", autocomplete: "off", spellcheck: "false",
		placeholder: "WXYZ123", value: gmrsState().call, style: "text-transform: uppercase; width: 8em" });
	const callNote = h("span", { class: "small muted" }, t("editor.lib.gmrs_help"));
	call.addEventListener("input", () => {
		const v = call.value.trim();
		callNote.textContent = !v ? t("editor.lib.gmrs_help") : gmrsCallValid(v) ? t("editor.lib.gmrs_ok") : t("editor.lib.gmrs_bad");
	});
	call.dispatchEvent(new Event("input"));
	draw(radio.sel.value);
	// Transmit on the personal radio services and marine: off until the user accepts responsibility
	const svcTx = h("input", { type: "checkbox", id: "rr-svctx" });
	const svc = h("div", { class: "notice warn" },
		h("p", { class: "small" }, t("editor.lib.svc_notice")),
		h("label", { class: "check" }, svcTx, " ", h("strong", {}, t("editor.lib.svc_accept"))));
	const body = [
		h("p", {}, t("editor.lib.lead")),
		radio.row,
		list,
		svc,
		h("div", { class: "form-row" }, h("label", { for: "rr-gmrs" }, t("editor.lib.gmrs_call")), call, callNote),
		h("p", { class: "small muted" }, t("editor.lib.rules")),
	];
	api.dialog(t("editor.lib.title"), body, t("editor.lib.go"), async (close) => {
		const ids = [...boxes].filter(([, b]) => b.checked).map(([id]) => id);
		if (!ids.length) return close();
		// GMRS transmit: the call sign found active in the FCC's records (the check fills in the Radio tab's GMRS
		// license); otherwise GMRS is added receive only
		const gc = call.value.trim().toUpperCase();
		let gmrsTx = "", gmrsWhy = "", gmrsWhyDetail = "";
		if (gmrsCallValid(gc) && ids.includes("gmrs") && svcTx.checked) {
			const known = gmrsState();
			let status = known.call === gc && known.verified && Date.now() - known.checked < 30 * 864e5 ? known.verified : "";
			if (!status) {
				callNote.textContent = t("editor.gmrs.checking");
				const r = await gmrsVerify(gc);
				status = r.status;
				if (r.why) gmrsWhyDetail = t("editor.gmrs.fcc.why", { why: r.why });
				if (status !== "unreachable") gmrsSave({ call: gc, verified: status, name: r.name || "", expires: r.expires || "", checked: Date.now() });
			}
			gmrsSave({ call: gc, accepted: true });
			if (status === "active") gmrsTx = gc;
			else gmrsWhy = [t("editor.gmrs.fcc." + status, { name: gmrsState().name, expires: gmrsState().expires }), gmrsWhyDetail].filter(Boolean).join(" ");
		}
		close();
		let out = null;
		api.change(t("editor.lib.undo"), () => {
			out = addGroups(api.model, ids, { radio: radio.sel.value, gmrsCall: gmrsTx, serviceTx: svcTx.checked, hamTx: hamTxAllowed() });
			if (!out.zones) return false;
		});
		if (!out.zones) {
			api.say(t("editor.lib.none_added"), "warn");
			return;
		}
		const extra = [];
		const full = out.skipped.filter((x) => x.why === "full" || x.why === "zones_full").length;
		if (full) extra.push(t("editor.lib.full", { n: full }));
		if (out.serviceRx) extra.push(t("editor.lib.svc_rx"));
		if (out.gmrsRx) extra.push(gmrsWhy ? `${t("editor.lib.gmrs_rx")} ${gmrsWhy}` : t("editor.lib.gmrs_rx"));
		if (out.atLowest) extra.push(t("editor.lib.power_low", { n: out.atLowest }));
		api.say([t("editor.lib.added", { channels: out.channels, zones: out.zones }), ...extra].join(" "), extra.length ? "warn" : "ok");
	});
}
