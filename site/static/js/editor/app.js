// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The Codeplug Editor page: a codeplug from a file or a radio, edited in tables and forms, saved to a file or
// written back to the radio. Everything runs in the page; the codeplug never leaves it unless the user puts it in a
// bug report (report.js). The working codeplug is kept in this browser (IndexedDB) so a reload doesn't lose edits.

import { h, t, ROOT, HOME, button, notice, download, progressBar, num as fmtNum, date as fmtDate } from "../flasher/dom.js";
import { equal } from "../flasher/bytes.js";
import { SerialStream, serialSupported, serialApi, RFOUNDRY_USB, CABLES, browserErrorKey, noDeviceChosen, knownRadioPort } from "../flasher/link.js";
import { CodeplugImage, IDDB_HEADER, EDITOR_REGIONS } from "../codeplug/image.js";
import { decode, encode, empty, remove, validate, newChannel, newContact, numberAll, assignNumbers, followListen, uniqueChannelNames } from "../codeplug/model.js";
import { LIMITS, decodeGeneral } from "../codeplug/records.js";
import { CpsSerial, TransportError, estimate, keepIdentity, IDENTITY, iddbRanges, idDbEnd } from "../codeplug/transport.js";
import { FastError } from "../codeplug/fastlink.js";
import { MENU_CATALOG } from "../codeplug/menu_catalog.js";
import { hamPart, gmrsPart } from "./hamtx.js";
import { bootImagePart, fitBootImage } from "./bootpart.js";
import { voicePart } from "./voicepart.js";
import { setAdminPrompt, tryAdminCode, tryMasterCode, adminStatus } from "./guard.js";
import { setCurrentRadio } from "./radiosel.js";
import { loadPrefs, getPref, setPref } from "./prefs.js";
import { LANG } from "../i18n.js";
import { areaForWrite, KEYS, RECORD_KEYS, SIG_HZ_MAX, SIG_HZ_UNIT, SIG_MS_MAX, SIG_STEPS } from "../codeplug/kv.js";
import { toSerial, CLICK_WAIT_MS } from "../flasher/netmode.js";
import { convert as convertDb, readHeader as dbHeader } from "../codeplug/iddb.js";
import { convertIddb, fitIddb, eraseIddb, iddbEnd } from "../codeplug/sources/output.js";
import { FakeCpsRadio } from "../codeplug/fakecps.js";
import { Grid } from "./grid.js";
import { History } from "./undo.js";
import { bulkColumns, columns, channelForm, formDialog, membersDialog, refLabel, parseAreaKey } from "./views.js";
import { systemsTab, systemsShown, modeSettingsPart } from "./modesview.js";
import { syncModes, countSecrets, withoutSecrets } from "../codeplug/channelmodes.js";
import { openFile, saveBytes, tftpBytes, datedName, FileError, imageFrom, saveDraft, loadDraft, clearDraft, saveRadioImage, loadRadioImage } from "./files.js";
import { extensions } from "./extensions.js";
import "./parts.js";
import * as diag from "../diag.js";
import { initReporting, reportedLine } from "../report.js";
import { updateFor } from "../flasher/version.js";

const TABS = ["radio", "menu", "keys", "channels", "zones", "contacts", "rxLists", "dtmfContacts", "aprs", "systems", "iddb", "problems"];
const TABLE_MAX = { channels: LIMITS.channels, zones: LIMITS.zones, contacts: LIMITS.contacts, rxLists: LIMITS.rxLists, dtmfContacts: LIMITS.dtmfContacts, aprs: LIMITS.aprs };

const S = {
	model: null,
	history: new History(),
	fileName: "codeplug",
	dirty: false,
	tab: "channels",
	grid: null,
	radios: [],
	conn: null,		// {transport, radio, image: the radio's bytes as last read or written, cable}
	lastRadioImage: null,	// the last connection's image, for a bug report after it closed
	areaSource: null,	// only a read/write on this connection establishes a settings merge baseline
	iddbChanged: false,
	sim: location.hash.startsWith("#sim"),		// #sim-foreign: a radio still holding stock data in its settings area
	filter: {},
};

const root = document.getElementById("editor");
const toolbar = h("div", { class: "ed-toolbar" });
const status = h("div", { class: "ed-status small muted", "aria-live": "polite" });
const tabs = h("nav", { class: "ed-tabs", role: "tablist", "aria-label": t("editor.tabs") });
const view = h("div", { class: "ed-view" });
const messages = h("div", { class: "ed-messages", "aria-live": "polite" });

// --- Model changes ---

function load(model, name, { fromRadio = false } = {}) {
	S.model = model;
	S.areaSource = fromRadio ? S.conn : null;
	S.fileName = name;
	S.history.reset();
	S.dirty = false;
	S.iddbChanged = false;
	S.iddbSkipped = null;
	if (!fromRadio && S.conn) S.conn.dbKnown = false;
	refresh();
	draftSoon();
}

// Run fn as one undoable change. A channel it left in a listen band (an import, a pasted RX) gets TX on RX in the same
// step, as decode gives a loaded one
function change(label, fn) {
	S.history.record(S.model, label);
	const before = new Set(S.model.channels);
	const r = fn();
	if (r === false) {
		S.history.cancel();
		return false;
	}
	// Channels this change added get names no other channel has (Name(2)...), still editable on the Channels tab
	const added = new Set(S.model.channels.filter((c) => !before.has(c)));
	if (added.size) {
		const n = uniqueChannelNames(S.model, added);
		if (n) setTimeout(() => say(t("editor.names.renamed", { n }), "warn"), 0);
	}
	for (const c of S.model.channels) followListen(c);
	S.dirty = true;
	refresh();
	draftSoon();
	return true;
}

let draftTimer = null;
let draftHeld = false;	// a codeplug that stopped the page waits for the user's choice: not written over (v0.4.1)
function draftSoon() {
	if (draftHeld) return;
	clearTimeout(draftTimer);
	draftTimer = setTimeout(() => {
		try {
			saveDraft({ bytes: saveBytes(encode(S.model)), name: S.fileName, dirty: S.dirty, at: new Date().toISOString() });
		} catch {
			// an invalid model can't be encoded yet; the next change saves it
		}
	}, 800);
}

// report: a failure worth a bug report gets the way to make one
// report: the record of the error shown (diag.error's return): under the message, that it was sent automatically, or
// how to report it
function say(text, kind = "info", { report = null } = {}) {
	if (kind === "bad") diag.note(`shown: ${text}`);
	const n = h("div", { class: `notice ${kind}` }, h("p", {}, text));
	const line = report ? reportedLine(report) : null;
	if (line) n.append(line);
	const close = button("×", () => n.remove(), { quiet: true });
	close.setAttribute("aria-label", t("editor.dismiss"));
	n.prepend(close);
	close.classList.add("ed-dismiss");
	messages.replaceChildren(n);
}

// --- Rendering ---

function problems() {
	return validate(S.model, { bands: S.conn?.radio?.bands_hz || null, features: features() });
}

// The connected radio's firmware features (its probe), which say the channel modes it runs; null without a radio
function features() {
	return S.conn ? S.conn.probe?.features ?? "" : null;
}

function refresh() {
	const p = problems();
	const errors = p.filter((x) => x.level === "error").length;
	renderToolbar(errors);
	const counts = {
		channels: S.model.channels.length, zones: S.model.zones.length, contacts: S.model.contacts.length,
		rxLists: S.model.rxLists.length, dtmfContacts: S.model.dtmfContacts.length, aprs: S.model.aprs.length,
		systems: S.model.systems?.length || 0, iddb: S.model.iddb?.count || 0, problems: p.length,
	};
	// the Systems tab only where a mode that has systems is offered, or the codeplug has systems
	tabs.replaceChildren(...TABS.filter((k) => k !== "systems" || systemsShown(S.model, features())).map((k) => {
		const b = h("button", { type: "button", role: "tab", "aria-selected": String(S.tab === k), class: k === "problems" && errors ? "has-errors" : "",
			onclick: () => show(k) }, t(`editor.tab.${k}`), k in counts && k !== "radio" ? h("span", { class: "ed-count" }, String(counts[k])) : null);
		return b;
	}));
	const conn = S.conn ? t("editor.status.connected", { radio: S.conn.radio.name }) : "";
	status.textContent = [S.fileName, S.dirty ? t("editor.status.unsaved") : t("editor.status.saved"), conn].filter(Boolean).join(" · ");
	renderView(p);
}

function show(tab) {
	S.tab = tab;
	S.grid = null;
	refresh();
}

function renderToolbar(errors) {
	const save = h("details", { class: "ed-menu" }, h("summary", { class: "btn" }, t("editor.save")),
		h("div", { class: "ed-menu-list" },
			button(t("editor.save.bin"), () => saveFile("bin")),
			button(t("editor.save.tftp"), () => saveFile("tftp")),
			...extensions.saveItems(api()).map(([label, fn]) => button(label, fn))));
	save.addEventListener("click", (e) => {
		if (e.target.closest(".ed-menu-list button")) save.open = false;
	});
	const input = h("input", { type: "file", accept: ".bin,.zip,.yaml,.yml,.csv,.txt", hidden: true, onchange: async () => {
		const f = input.files?.[0];
		input.value = "";
		if (f) await openPicked(f.name, new Uint8Array(await f.arrayBuffer()));
	} });
	toolbar.replaceChildren(
		h("div", { class: "ed-group" },
			button(t("editor.new"), newCodeplug),
			button(t("editor.open"), () => input.click()), input,
			save),
		h("div", { class: "ed-group" },
			button(t("editor.read"), readRadio),
			button(t("editor.write"), writeRadio, { primary: true })),
		h("div", { class: "ed-group" },
			button(t("editor.undo"), undo, { disabled: !S.history.canUndo, quiet: true }),
			button(t("editor.redo"), redo, { disabled: !S.history.canRedo, quiet: true })),
	);
}

function renderView(p) {
	const tab = S.tab;
	if (tab === "radio") return view.replaceChildren(...withUndo(radioTab()));
	if (tab === "menu") return view.replaceChildren(...withUndo([h("div", {}, ...menuSettingsPart())]));
	if (tab === "keys") return view.replaceChildren(...withUndo(keysTab()));
	if (tab === "iddb") return view.replaceChildren(...withUndo(extensions.iddbTab(api())));
	if (tab === "systems") return view.replaceChildren(...withUndo(systemsTab(api(), features())));
	if (tab === "problems") return view.replaceChildren(...withUndo(problemsTab(p)));
	// a table: keep the grid (focus, sort, selection) when only its rows changed
	if (S.grid && S.grid.table === tab) {
		S.grid.g.setRows(S.model[tab]);
		S.grid.update();
		return;
	}
	const g = new Grid({
		columns: columns(tab, S.model, t, { features: features() }), rows: S.model[tab], t, empty: t(`editor.empty.${tab}`),
		onChange: (row, col, value) => {
			let err = null;
			change(col.key === "number" ? t("editor.undo.move") : t("editor.undo.edit"), () => {
				err = col.set(row, value);
				return err ? false : undefined;
			});
			// a channel given a new number moved there: the list shows it
			if (!err && col.key === "number") setTimeout(() => S.grid?.g.focusRow(row), 0);
			return err;
		},
		onSelect: () => S.grid?.update(),
		onOpen: tab === "channels" || tab === "zones" || tab === "rxLists" ? (r) => openRecord(tab, r) : null,
		// the Channels tab in pages, 15 channels by default, 15 the fewest (the size is kept in this browser)
		...(tab === "channels" ? { pageSize: 15, pageKey: "rfc.channels_per_page" } : {}),
	});
	g.filter = S.filter[tab] || "";
	g.render();
	const filter = h("input", { type: "search", class: "ed-filter", placeholder: t("editor.filter"), "aria-label": t("editor.filter"), value: g.filter,
		oninput: (e) => {
			S.filter[tab] = e.target.value;
			g.setFilter(e.target.value);
		} });
	const actions = h("div", { class: "ed-actions" });
	const update = () => actions.replaceChildren(...tableActions(tab, g));
	S.grid = { table: tab, g, update };
	update();
	view.replaceChildren(h("div", { class: "ed-bar" }, actions, filter), g.el);
}

function tableActions(tab, g) {
	const sel = g.selection();
	const full = S.model[tab].length >= TABLE_MAX[tab];
	const numbered = tab !== "zones";
	const out = [
		// first, so it sits above the row checkboxes it acts on; not on a table with nothing it can set (zones, RX lists)
		bulkColumns(tab, S.model, t, { features: features() }).length ? button(sel.length ? t("editor.bulk_edit_n", { n: sel.length }) : t("editor.bulk_edit"), () => bulkSet(tab, g), { disabled: sel.length < 2 }) : null,
		button(t("editor.add"), () => addRecord(tab, g), { disabled: full }),
		button(t("editor.duplicate"), () => duplicate(tab, g), { disabled: full || !g.targets().length }),
		button(t("editor.delete"), () => del(tab, g), { disabled: !g.targets().length, danger: true }),
		button(t("editor.move_up"), () => move(tab, g, -1), { disabled: !g.targets().length, quiet: true }),
		button(t("editor.move_down"), () => move(tab, g, 1), { disabled: !g.targets().length, quiet: true }),
	].filter(Boolean);
	if (numbered) out.push(button(t("editor.renumber"), () => renumber(tab), { quiet: true }));
	// Undo here too, and back to the start of the session (an accidental delete or move, however long ago): on every tab
	out.push(...undoButtons());
	out.push(...extensions.tableActions(tab, api()));
	return out;
}

// Undo (naming what it takes back) and Revert All, on every tab of the editor (JARFF v0.2.9)
function undoButtons() {
	const ub = button(S.history.undoLabel ? t("editor.undo_what", { what: S.history.undoLabel }) : t("editor.undo"), undo,
		{ disabled: !S.history.canUndo, quiet: true });
	const rb = button(t("editor.revert_all"), () => confirmDialog(t("editor.revert_all_text", { n: S.history.depth }), t("editor.revert_all"), () => {
		if (S.history.undoAll(S.model)) {
			S.dirty = true;
			refresh();
			draftSoon();
			say(t("editor.revert_all_done"), "ok");
		}
	}), { disabled: !S.history.canUndo, quiet: true });
	return [ub, rb];
}

// A tab that isn't a table: the undo bar above it
function withUndo(content) {
	return [h("div", { class: "ed-bar" }, h("div", { class: "ed-actions" }, ...undoButtons())), ...[].concat(content)];
}

// --- Table actions ---

function blank(tab) {
	const n = (base) => {
		const names = new Set(S.model[tab].map((x) => x.name));
		let i = S.model[tab].length + 1;
		while (names.has(`${base} ${i}`)) i++;
		return `${base} ${i}`;
	};
	switch (tab) {
	case "channels": return newChannel({ name: n(t("editor.new.channel")) });
	case "contacts": return newContact({ name: n(t("editor.new.contact")), id: 9 });
	case "zones": return { name: n(t("editor.new.zone")), channels: [] };
	case "rxLists": return { number: null, name: n(t("editor.new.rx_list")), contacts: [] };
	case "dtmfContacts": return { number: null, name: n(t("editor.new.dtmf")), code: "0" };
	case "aprs": return { number: null, name: "APRS", ssid: 7, lat: 0, lon: 0, path1: "WIDE1-1", path2: "", symTable: "/", symCode: ">", comment: "", txHz: 0, baud300: false, useFixed: false, qsy: false, silent: false, ambiguity: 0 };
	}
}

function addRecord(tab, g) {
	const r = blank(tab);
	change(t("editor.undo.add"), () => {
		S.model[tab].push(r);
		if (tab !== "zones") assignNumbers(S.model[tab], TABLE_MAX[tab]);
	});
	g.focusRow(r);
	if (tab === "zones" || tab === "rxLists") openRecord(tab, r);
}

function duplicate(tab, g) {
	const src = g.targets();
	const room = TABLE_MAX[tab] - S.model[tab].length;
	change(t("editor.undo.duplicate"), () => {
		for (const r of src.slice(0, room)) {
			const c = { ...r, number: null, name: (r.name + " +").slice(0, tab === "aprs" ? LIMITS.aprsName : LIMITS.name) };
			for (const k of Object.keys(c)) if (Array.isArray(c[k])) c[k] = c[k].slice();
			S.model[tab].push(c);
		}
		if (tab !== "zones") assignNumbers(S.model[tab], TABLE_MAX[tab]);
	});
}

function del(tab, g) {
	const items = g.targets();
	if (!items.length) return;
	const go = () => change(t("editor.undo.delete"), () => remove(S.model, tab, items));
	if (items.length === 1) return go();
	confirmDialog(t("editor.delete_confirm", { n: items.length }), t("editor.delete"), go);
}

function move(tab, g, d) {
	const items = g.targets();
	change(t("editor.undo.move"), () => {
		if (tab === "zones") {
			const list = S.model.zones;
			const idx = items.map((x) => list.indexOf(x)).sort((a, b) => (d < 0 ? a - b : b - a));
			for (const i of idx) {
				const j = i + d;
				if (j < 0 || j >= list.length || items.includes(list[j])) continue;
				[list[i], list[j]] = [list[j], list[i]];
			}
			return;
		}
		// numbered records swap numbers with their neighbor in number order
		const list = [...S.model[tab]].sort((a, b) => a.number - b.number);
		const idx = items.map((x) => list.indexOf(x)).sort((a, b) => (d < 0 ? a - b : b - a));
		for (const i of idx) {
			const j = i + d;
			if (j < 0 || j >= list.length || items.includes(list[j])) continue;
			[list[i].number, list[j].number] = [list[j].number, list[i].number];
			[list[i], list[j]] = [list[j], list[i]];
		}
		S.model[tab].sort((a, b) => a.number - b.number);
	});
	g.sort = null;
	g.render();
}

function renumber(tab) {
	change(t("editor.undo.renumber"), () => {
		const list = [...S.model[tab]].sort((a, b) => a.number - b.number);
		list.forEach((r, i) => (r.number = i + 1));
		S.model[tab] = list;
	});
}

function bulkSet(tab, g) {
	const rows = g.selection();
	const cols = bulkColumns(tab, S.model, t, { features: features() });
	if (!cols.length) return;
	const pickCol = h("select", {}, ...cols.map((c, i) => h("option", { value: String(i) }, c.label)));
	const slot = h("div");
	const errs = h("p", { class: "notice bad", hidden: true });
	let input;
	const fill = () => {
		const c = cols[pickCol.selectedIndex];
		if (c.type === "select") {
			const opts = c.options(rows[0]);
			input = h("select", {}, ...opts.map(([, label], i) => h("option", { value: String(i) }, label)));
			input._opts = opts;
		} else if (c.type === "bool") {
			input = h("select", {}, h("option", { value: "1" }, t("editor.yes")), h("option", { value: "0" }, t("editor.no")));
		} else input = h("input", { type: "text" });
		slot.replaceChildren(h("label", {}, t("editor.value"), input));
	};
	pickCol.addEventListener("change", fill);
	fill();
	dialog(t("editor.bulk_edit_n", { n: rows.length }), [h("label", {}, t("editor.field"), pickCol), slot, errs], t("editor.apply"), (close) => {
		const c = cols[pickCol.selectedIndex];
		const v = c.type === "select" ? input._opts[input.selectedIndex][0] : c.type === "bool" ? input.value === "1" : input.value;
		let err = null;
		change(t("editor.undo.edit"), () => {
			for (const r of rows) {
				err = c.set(r, v);
				if (err) return false;
			}
		});
		if (err) {
			errs.hidden = false;
			errs.textContent = err;
			return;
		}
		close();
	});
}

function openRecord(tab, r) {
	if (tab === "channels") {
		// a channel of a kind keeps its stand-in record (channelmodes.js syncModes), whatever the form's hidden fields hold
		formDialog(t("editor.channel_title", { name: r.name }), channelForm(S.model, t, { features: features() }), r, t, (work) => change(t("editor.undo.edit"), () => {
			Object.assign(r, work);
			syncModes(S.model);
		}));
	} else if (tab === "zones") {
		// A zone's channels by name and frequency, numbered by their place in the zone (as the radio shows them), not by
		// the channel list's numbers
		membersDialog(t("editor.zone_title", { name: r.name }), r.channels, [...S.model.channels].sort((a, b) => a.number - b.number), LIMITS.zoneChannels, t,
			(c) => `${c.name} (${(c.rxHz / 1e6).toFixed(4)})`, (list) => change(t("editor.undo.edit"), () => (r.channels = list)), { numbered: true });
	} else if (tab === "rxLists") {
		membersDialog(t("editor.rx_list_title", { name: r.name }), r.contacts, S.model.contacts.filter((c) => c.type === "group"), LIMITS.rxListContacts, t,
			(c) => `${c.name} (${c.id})`, (list) => change(t("editor.undo.edit"), () => (r.contacts = list)));
	}
}

// --- Radio tab: the radio-wide settings ---

function radioTab() {
	const g = S.model.general;
	const field = (key, label, max, help, parse) => {
		const input = h("input", { type: "text", value: g[key] ?? "", maxlength: max, id: "g-" + key, spellcheck: "false" });
		const err = h("span", { class: "small ed-err" });
		input.addEventListener("change", () => {
			const res = parse(input.value);
			if (res.error) {
				err.textContent = res.error;
				return;
			}
			err.textContent = "";
			change(t("editor.undo.edit"), () => (S.model.general = { ...S.model.general, [key]: res.value }));
		});
		return h("div", { class: "form-row" }, h("label", { for: "g-" + key }, label), input, help ? h("span", { class: "small muted" }, help) : null, err);
	};
	const text = (max) => (v) => (v.length > max ? { error: t("editor.err.too_long", { max }) } : { value: v });
	const num = (lo, hi) => (v) => {
		const n = Number(v.trim() || 0);
		return Number.isInteger(n) && n >= lo && n <= hi ? { value: n } : { error: t("editor.err.range", { min: lo, max: hi }) };
	};
	// a number kept as a key of the settings area (kv.js KEYS): the row gives its range, empty is an absent key
	const areaKey = (name) => (v) => parseAreaKey(KEYS.find((row) => row.name === name), v, t);
	// a bool kept as a key of the settings area: Not set (an absent key, the radio keeps its own), On or Off
	const onOff = (key, label) => {
		const sel = h("select", { id: "g-" + key },
			h("option", { value: "" }, t("editor.general.not_set")),
			h("option", { value: "1" }, t("editor.general.on")),
			h("option", { value: "0" }, t("editor.general.off")));
		sel.value = g[key] == null ? "" : g[key] ? "1" : "0";
		sel.addEventListener("change", () => change(t("editor.undo.edit"),
			() => (S.model.general = { ...S.model.general, [key]: sel.value === "" ? null : sel.value === "1" })));
		return h("div", { class: "form-row" }, h("label", { for: "g-" + key }, label), sel,
			h("span", { class: "small muted" }, t("editor.general.tone_help")));
	};
	// a signaling tone record of the settings area (kv.js RECORD_KEYS, codeplug-settings.md 3.3): Not set, or Set with the
	// outputs and the ten steps. A value out of range is the Problems tab's to say
	const sigBlock = (row) => {
		const rec = g[row.name];
		const id = `g-${row.name}`;
		const put = (next) => change(t("editor.undo.edit"), () => (S.model.general = { ...S.model.general, [row.name]: next }));
		const title = h("h4", { class: "sig-title" }, t(`editor.sig.${row.name.slice(3).toLowerCase()}`));
		if (rec == null) {
			return h("section", { class: "sig-card sig-off" }, h("div", { class: "sig-head" }, title,
				h("span", { class: "small muted sig-state" }, t("editor.sig.unset")),
				button(t("editor.sig.customize"), () => put({ dmr: 0, fm: 0, hz: Array(SIG_STEPS).fill(0), ms: Array(SIG_STEPS).fill(0) }), { quiet: true })));
		}
		const outputs = (key, air) => {
			const o = h("select", { id: `${id}-${key}` },
				...[0, 1, 2, 3, 4].filter((v) => air || (v !== 3 && v !== 4)).map((v) => h("option", { value: String(v) }, t(`editor.sig.out.${v}`))));
			o.value = String(rec[key]);
			o.addEventListener("change", () => put({ ...rec, [key]: Number(o.value) }));
			return h("div", { class: "form-row" }, h("label", { for: o.id }, t(`editor.sig.${key}`)), o);
		};
		// a step's cell: a number that stays as typed until it is valid; an out of range one is marked, never clamped
		const cell = (key, i, max, step) => {
			const bad = rec[key][i] > max || rec[key][i] % step !== 0;
			const inp = h("input", { type: "number", min: "0", max: String(max), step: String(step), value: String(rec[key][i]), inputmode: "numeric",
				class: bad ? "sig-bad" : "", "aria-invalid": bad ? "true" : "false",
				"aria-label": `${t("editor.sig.step", { n: i + 1 })} ${t(`editor.sig.${key === "hz" ? "hz" : "ms"}`)}` });
			inp.addEventListener("change", () => {
				const n = Math.trunc(Number(inp.value));
				put({ ...rec, [key]: rec[key].map((x, j) => (j === i ? (Number.isFinite(n) && n >= 0 ? n : 0) : x)) });
			});
			return h("td", {}, inp);
		};
		// the chain ends at the first step of 0 ms (kv.js, sigtone.h), so the steps after it are shown dimmed
		let ended = false;
		const rows = Array.from({ length: SIG_STEPS }, (_, i) => {
			const dim = ended;
			if (rec.ms[i] === 0) ended = true;
			return h("tr", { class: dim ? "sig-dim" : "" }, h("th", { scope: "row" }, String(i + 1)),
				cell("hz", i, SIG_HZ_MAX, SIG_HZ_UNIT), cell("ms", i, SIG_MS_MAX, 10));
		});
		let total = 0;
		for (const m of rec.ms) {
			if (m === 0) break;
			total += m;
		}
		const sum = h("p", { class: "small sig-total" + (total > SIG_MS_MAX ? " ed-err" : " muted") },
			total === 0 ? t("editor.sig.empty") : t(total > SIG_MS_MAX ? "editor.sig.over" : "editor.sig.total", { ms: total, max: SIG_MS_MAX }));
		const roll = h("div", { class: "sig-roll", role: "img", "aria-label": t("editor.sig.roll", { ms: total }) });
		roll.innerHTML = sigRollSvg(rec);
		const play = button(t("editor.sig.play"), () => sigPlay(rec, play, t), { quiet: true });
		return h("section", { class: "sig-card" },
			h("div", { class: "sig-head" }, title, play, button(t("editor.sig.reset"), () => put(null), { quiet: true })),
			h("div", { class: "sig-body" },
				h("div", { class: "sig-side" }, h("div", { class: "sig-outs" }, outputs("dmr", row.air), outputs("fm", row.fmAir)), roll, sum),
				h("div", { class: "sig-tables" }, ...[rows.slice(0, SIG_STEPS / 2), rows.slice(SIG_STEPS / 2)].map((half) =>
					h("table", { class: "sig-steps" },
						h("thead", {}, h("tr", {}, h("th", {}, t("editor.sig.step_col")), h("th", {}, t("editor.sig.hz")), h("th", {}, t("editor.sig.ms")))),
						h("tbody", {}, ...half))))));
	};
	const parts = [
		h("div", { class: "form-grid ed-radio-form" },
			field("dmrId", t("editor.general.dmr_id"), 8, t("editor.general.dmr_id_help"), num(0, 0xFFFFFF)),
			field("radioName", t("editor.general.radio_name"), LIMITS.radioName, t("editor.general.radio_name_help"), text(LIMITS.radioName)),
			field("bootLine1", t("editor.general.boot1"), LIMITS.bootText, null, text(LIMITS.bootText)),
			field("bootLine2", t("editor.general.boot2"), LIMITS.bootText, null, text(LIMITS.bootText)),
			field("groupHang", t("editor.general.group_hang"), 3, t("editor.general.hang_help"), num(0, 255)),
			field("privateHang", t("editor.general.private_hang"), 3, t("editor.general.hang_help"), num(0, 255)),
			field("arsServer", t("editor.general.ars_server"), 8, t("editor.general.ars_server_help"), areaKey("arsServer")),
			field("ipGateway", t("editor.general.ip_gateway"), 8, t("editor.general.ip_gateway_help"), areaKey("ipGateway")),
			onOff("callEndTone", t("editor.general.call_end_tone")),
			onOff("totWarnTone", t("editor.general.tot_warn_tone")),
			onOff("batteryTone", t("editor.general.battery_tone")),
			onOff("txDenyTone", t("editor.general.tx_deny_tone")),
			onOff("bcastFm", t("editor.general.bcast_fm")),
			...modeSettingsPart(api(), features())),
		h("h3", {}, t("editor.sig.title")),
		h("p", { class: "small muted" }, t("editor.sig.help")),
		h("div", { class: "sig-grid" }, ...RECORD_KEYS.map(sigBlock)),
		...hamPart({ h, t }),
		...gmrsPart({ h, t }),
		...bootImagePart(api()),
	];
	if (S.conn) {
		const p = S.conn.probe;
		parts.push(h("h3", {}, t("editor.connected_radio")), h("dl", { class: "specs" },
			h("dt", {}, t("editor.radio_model")), h("dd", {}, S.conn.radio.name),
			h("dt", {}, t("editor.firmware")), h("dd", {}, p?.git || "?")));
	}
	return h("div", {}, ...parts);
}

// --- The radio's own Settings menu (its own tab) and programmable keys (JARFF) ---

// The radios this fork is for: their programmable keys (board.side_key_names, in Settings > Keys order) and power
// levels (Settings > Talk & listen > Default power). Rows a radio doesn't have are left out for it
// keys: [name as printed, its slot in Settings > Keys (board.side_keys, then board.home_keys)], in the order shown;
// note: what its press does at Default, where that matters
const plain = (keys) => keys.map(([name, job], i) => [name, i, [0, 0], job]);
const MENU_RADIOS = {
	// keys: [name as printed, its Settings > Keys slot, [press, hold] preset (menu_catalog values: 0 Default, 2 Monitor,
	// 4 Power level, 5 Next zone, 6 Prev zone, 7 Scan, 8 Emergency, 15 Dual watch, 16 A/B, 24 FM radio), its Default
	// job]. Emergency only on a side key's hold (a home key's hold can't take it); FM radio on the DM-32UV only
	dm32: { name: "Baofeng DM-32UV", keys: [["SK1", 0, [2, 7], "monitor"], ["SK2", 1, [16, 15], "ab"], ["P1", 2, [6, 4], "prev_zone"],
		["P2", 3, [5, 24], "next_zone"], ["Up", 4, [0, 0], "chan_up"], ["Down", 5, [0, 0], "chan_down"]],
		power: ["500 mW", "1 W", "2.5 W", "5 W", "8 W (9 W VHF)"], hide: [60, 65, 163], note: "editor.menu.keys_note_dm32" },
	dm1701: { name: "Baofeng DM-1701", keys: [["SK1", 0, [2, 7], "monitor"], ["SK2", 1, [16, 15], "ab_dual"], ["SK3", 2, [4, 8], "power_emerg"],
		["P1", 3, [6, 0], "prev_zone"], ["P2", 4, [5, 0], "next_zone"]],
		power: ["250 mW", "500 mW", "1 W", "2.5 W", "5 W"], hide: [60, 65, 74, 75, 163] },
	db25d: { name: "Radioddity DB25-D Pro", keys: [["P1", 6, [0, 0], "quick"], ["P2", 7, [0, 0], "context"], ["P3", 0, [2, 7], "monitor"],
		["TONE", 1, [16, 15], "ab"], ["Mic P4", 2, [0, 0], "ok"], ["Mic P5", 3, [0, 0], "back"], ["Mic P6", 4, [0, 0], "quick"],
		["Mic P7", 5, [0, 0], "context"]],
		power: ["L--", "L-", "L", "M", "H"], hide: [60, 65, 74], note: "editor.menu.keys_note_db25d" },
	// The simulation-tested radios. Presets are all Default, so a key keeps the radio's own job until another is picked
	d578uv: { name: "AnyTone AT-D578UV / UVA", keys: plain([["P3", "monitor"], ["P4", "ab_dual"], ["P5", "own"], ["P6", "own"], ["PUSH", "own"]]),
		power: ["1 W", "10 W", "25 W", "45 W (50 W VHF)"], hide: [60, 65, 163] },
	dm1801pro: { name: "Baofeng DM-1801 Pro", keys: plain([["SK1", "monitor"], ["SK2", "ab"], ["SOS", "own"], ["A/B", "ab_dual"], ["VFO/MR", "own"]]),
		power: ["250 mW", "1 W", "2.5 W", "4 W", "7 W"], hide: [60, 65, 163] },
	dm36: { name: "Baofeng DM-36", keys: [["SK1", 0, [0, 0], "monitor"], ["SK2", 1, [0, 0], "ab"], ["P1", 2, [0, 0], "prev_zone"],
		["P2", 3, [0, 0], "next_zone"], ["Up", 4, [0, 0], "chan_up"], ["Down", 5, [0, 0], "chan_down"]],
		power: ["L-", "L", "M", "M+", "H"], hide: [60, 65, 163] },
	gd88: { name: "Radioddity GD-88", keys: plain([["SK1", "ab_dual"], ["SK2", "monitor"], ["SOS", "own"]]),
		power: ["100 mW", "500 mW", "1 W", "2.5 W", "5 W"], hide: [60, 65, 163] },
	md380: { name: "TYT MD-380", keys: plain([["SK1", "monitor"], ["SK2", "ab"]]),
		power: ["100 mW", "500 mW", "1 W", "2.5 W", "5 W"], hide: [60, 65, 163] },
	md9600: { name: "TYT MD-9600", keys: plain([["P3", "monitor"], ["P4", "own"], ["Orange", "own"]]),
		power: ["1 W", "2.5 W", "5 W", "10 W", "15 W (20 W VHF)", "25 W", "35 W (40 W VHF)"], hide: [60, 65, 163] },
	mduv380: { name: "TYT MD-UV380", keys: plain([["SK1", "monitor"], ["SK2", "ab"]]),
		power: ["250 mW", "500 mW", "750 mW", "1 W", "2 W", "3 W", "5 W (4 W)", "10 W (5 W)"], hide: [60, 65, 163] },
	rt10: { name: "Radtel RT-10", keys: plain([["SK1", "monitor"], ["SK2", "own"]]), power: ["Low", "High"], hide: [60, 65, 163] },
};
// The connected radio's entry, if it has one (the D578UVA shares the D578UV's)
const menuRadioOf = (id) => { const k = id === "d578uva" ? "d578uv" : id; return k && Object.hasOwn(MENU_RADIOS, k) ? k : null; };
const MENU_KEY_FIRST = 42, MENU_POWER = 85;	// UI_SET_KEY_FIRST, UI_SET_MASTER_POWER (core/ui/ui_svc.h)
let menuRadio = "dm32";
let menuOpen = "";	// the settings group shown open: one at a time, kept across redraws

// The programmable keys left unset get the radio's own defaults written, so the radio always receives every key
// (0 is Default: the job the radio gives the key; the others are the same job named)
function fillKeyDefaults(radio) {
	const R = MENU_RADIOS[radio];
	if (!R) return false;
	let changed = false;
	const g = { ...S.model.general };
	for (const [, k, def] of R.keys) {
		for (const [i, id] of [MENU_KEY_FIRST + 2 * k, MENU_KEY_FIRST + 2 * k + 1].entries()) {
			if (g[`menu${id}`] == null && MENU_CATALOG.some((r) => r.id === id)) {
				g[`menu${id}`] = def[i];
				changed = true;
			}
		}
	}
	if (changed) S.model.general = g;
	return changed;
}
const tl = (x) => (x ? x[LANG] || x.en : "");

// The radio the menu settings and keys are for: the connected radio, else the one picked (shared by both tabs)
function radioPicker() {
	const radio = menuRadioOf(S.conn?.radio?.id) || menuRadio;
	const pick = h("select", { id: "m-radio" }, ...Object.entries(MENU_RADIOS).map(([k, x]) => h("option", { value: k }, x.name)));
	pick.value = radio;
	pick.disabled = !!menuRadioOf(S.conn?.radio?.id);
	pick.addEventListener("change", () => {
		menuRadio = pick.value;
		// Another radio's keys sit in other slots: start its keys from its own defaults
		const g = { ...S.model.general };
		for (const r of MENU_CATALOG) if (!r.label) g[`menu${r.id}`] = null;
		S.model.general = g;
		fillKeyDefaults(menuRadio);
		refresh();
	});
	return pick;
}

// --- Programmable Keys tab: every key as a card, its press and long press jobs as tiles grouped by kind (v0.4) ---

const KEY_KINDS = [
	["basic", [0, 1]],
	["listen", [2, 21, 15, 16, 24]],
	["zones", [25, 26, 5, 6, 13, 17, 14]],
	["volume", [27, 28]],
	["scan", [7, 20]],
	["talk", [3, 4, 22, 18, 12, 19, 23, 8]],
];

function keysTab() {
	const radio = menuRadioOf(S.conn?.radio?.id) || menuRadio;
	setCurrentRadio(radio);
	const R = MENU_RADIOS[radio];
	fillKeyDefaults(radio);
	const set = (name, v) => change(t("editor.undo.edit"), () => (S.model.general = { ...S.model.general, [name]: v }));
	const row = (id) => MENU_CATALOG.find((r) => r.id === id && !r.label && !R.hide.includes(r.id));
	const nameOf = (r, v, job) => {
		const o = r.options.find(([x]) => x === v);
		const n = o ? tl(o[1]) : String(v);
		return v === 0 && job ? `${n} (${job})` : n;
	};
	// One action (press or long press) of one key: its choices as tiles, by kind
	const tiles = (r, job, label) => {
		const name = `menu${r.id}`, cur = S.model.general[name] ?? 0;
		const opts = r.options.filter(([v]) => !(v === 24 && radio !== "dm32" && radio !== "dm36"));
		const used = new Set();
		const groups = [];
		for (const [kind, ids] of KEY_KINDS) {
			const mine = ids.filter((v) => opts.some(([x]) => x === v));
			mine.forEach((v) => used.add(v));
			if (mine.length) groups.push([kind, mine]);
		}
		const rest = opts.map(([v]) => v).filter((v) => !used.has(v));
		if (rest.length) groups.push(["other", rest]);
		return h("div", { class: "key-action" },
			h("div", { class: "key-action-head" }, h("b", {}, label), h("span", { class: "key-current" }, nameOf(r, cur, job))),
			...groups.map(([kind, ids]) => h("div", { class: "key-kind" },
				h("span", { class: "key-kind-name small muted" }, t("editor.keys.kind." + kind)),
				h("div", { class: "key-tiles", role: "radiogroup", "aria-label": `${label}: ${t("editor.keys.kind." + kind)}` },
					...ids.map((v) => {
						const on = v === cur;
						return h("button", { type: "button", class: "key-tile" + (on ? " on" : ""), role: "radio", "aria-checked": String(on),
							title: nameOf(r, v, job), onclick: () => !on && set(name, v) }, nameOf(r, v, v === 0 ? job : ""));
					})))));
	};
	const cards = R.keys.map(([kname, k, def, job]) => {
		const press = row(MENU_KEY_FIRST + 2 * k), hold = row(MENU_KEY_FIRST + 2 * k + 1);
		const jobName = t("editor.menu.job." + job);
		const reset = button(t("editor.keys.reset_key"), () => change(t("editor.undo.edit"), () => {
			const g = { ...S.model.general };
			if (press) g[`menu${press.id}`] = def[0];
			if (hold) g[`menu${hold.id}`] = def[1];
			S.model.general = g;
		}), { quiet: true });
		return h("section", { class: "key-card" },
			h("header", { class: "key-card-head" },
				h("span", { class: "key-cap" }, kname),
				h("span", { class: "small muted" }, t("editor.menu.default_job", { job: jobName })), reset),
			press ? tiles(press, jobName, t("editor.menu.press")) : "",
			hold ? tiles(hold, t("editor.menu.job.own"), t("editor.menu.hold")) : "");
	});
	const resetAll = button(t("editor.keys.reset_all"), () => change(t("editor.undo.edit"), () => {
		const g = { ...S.model.general };
		for (const r of MENU_CATALOG) if (!r.label) g[`menu${r.id}`] = null;
		S.model.general = g;
		fillKeyDefaults(radio);
	}), { quiet: true });
	return [
		h("h3", {}, t("editor.menu.keys")),
		h("p", { class: "small muted" }, t("editor.menu.keys_help")),
		h("div", { class: "key-toolbar" }, h("label", { for: "m-radio" }, t("editor.lib.radio")), radioPicker(), resetAll),
		R.note ? h("p", { class: "small muted" }, t(R.note)) : "",
		h("div", { class: "key-cards" }, ...cards),
	];
}

function menuSettingsPart() {
	const g = S.model.general;
	const radio = menuRadioOf(S.conn?.radio?.id) || menuRadio;
	setCurrentRadio(radio);
	const R = MENU_RADIOS[radio];
	const set = (name, v) => change(t("editor.undo.edit"), () => (S.model.general = { ...S.model.general, [name]: v }));
	fillKeyDefaults(radio);
	// What Default does on each key slot here, shown in its Default option
	const keyJob = {};
	for (const [, k, , job] of R.keys) {
		keyJob[MENU_KEY_FIRST + 2 * k] = t("editor.menu.job." + job);
		keyJob[MENU_KEY_FIRST + 2 * k + 1] = t("editor.menu.job.own");
	}
	// One control a row: Not set (the radio keeps its own), or a value
	const control = (r) => {
		const name = `menu${r.id}`, id = "m-" + r.id, cur = S.model.general[name];
		const isKey = !r.label;
		const sel = (opts) => {
			const el = h("select", { id }, ...(isKey ? [] : [h("option", { value: "" }, t("editor.general.not_set"))]),
				...opts.map(([v, label]) => h("option", { value: String(v) }, label)));
			el.value = cur == null ? "" : String(typeof cur === "boolean" ? Number(cur) : cur);
			el.addEventListener("change", () => set(name, el.value === "" ? null : r.type === "toggle" ? el.value === "1" : Number(el.value)));
			return el;
		};
		if (r.type === "toggle") return sel([[1, t("editor.general.on")], [0, t("editor.general.off")]]);
		if (r.type === "list") return sel(r.options.filter(([v]) => !(isKey && v === 24 && radio !== "dm32" && radio !== "dm36"))	// FM radio: the DM-32UV's broadcast receiver
			.map(([v, n]) => [v, v === 0 && isKey && keyJob[r.id] ? `${tl(n)} (${keyJob[r.id]})` : tl(n)]));
		if (r.id === MENU_POWER) return sel(R.power.map((p, i) => [i, p]));
		const input = h("input", { type: "number", id, min: r.min, max: r.max, step: r.step || 1, value: cur ?? "", placeholder: t("editor.general.not_set"), style: "width: 8em" });
		const err = h("span", { class: "small ed-err" });
		input.addEventListener("change", () => {
			const v = input.value.trim();
			if (v === "") return set(name, null);
			const n = Number(v);
			if (!Number.isInteger(n) || n < r.min || n > r.max) {
				err.textContent = t("editor.err.range", { min: r.min, max: r.max });
				return;
			}
			err.textContent = "";
			set(name, n);
		});
		return h("span", {}, input, r.unit ? ` ${r.unit.trim()}` : "", " ", err);
	};
	const rows = MENU_CATALOG.filter((r) => !R.hide.includes(r.id));
	const settings = rows.filter((r) => r.label);
	const groups = [];
	for (const r of settings) {
		let grp = groups.find((x) => x.name === r.group.en);
		if (!grp) groups.push((grp = { name: r.group.en, label: tl(r.group), rows: [] }));
		grp.rows.push(r);
	}
	const pick = radioPicker();
	const voice = voicePart(api());
	return [
		// The title and the radio on one line, the notes under them: the settings below need the screen's height
		h("div", { class: "menu-head" }, h("h3", {}, t("editor.menu.title")), h("label", { for: "m-radio" }, t("editor.lib.radio")), pick, voice.label, voice.sel),
		h("p", { class: "small muted menu-help" }, t("editor.menu.help"), " ", t("editor.menu.keys_moved")),
		voice.note,
		// The categories never move: the open one's arrow points down and its settings show below them all
		...menuCategories(groups, control),
	];
}

// The category buttons in their fixed order, then one panel for each. One panel shows at a time, and a second press closes it
function menuCategories(groups, control) {
	const tabs = [], panels = [];
	const show = () => groups.forEach((grp, i) => {
		const open = menuOpen === grp.name;
		tabs[i].setAttribute("aria-expanded", String(open));
		panels[i].hidden = !open;
	});
	groups.forEach((grp, i) => {
		tabs.push(h("button", { type: "button", class: "menu-cat", "data-group": grp.name, "aria-controls": "menu-panel-" + i }, grp.label));
		panels.push(h("section", { class: "menu-group", id: "menu-panel-" + i, "aria-label": grp.label }, h("h4", {}, grp.label),
			h("div", { class: "form-grid" }, ...grp.rows.map((r) =>
				h("div", { class: "form-row" }, h("label", { for: "m-" + r.id }, tl(r.label)), control(r))))));
		tabs[i].addEventListener("click", () => {
			menuOpen = menuOpen === grp.name ? "" : grp.name;
			show();
		});
	});
	show();
	return [h("div", { class: "menu-cats" }, ...tabs), ...panels];
}

// --- Signaling tone roll and preview ---

// The chain as a pitch against time: a bar a step, as wide as it lasts on a fixed axis of SIG_MS_MAX and as high as its
// frequency (0 to SIG_HZ_MAX). A pause is a tick on the baseline. Steps after the first of 0 ms are not drawn; what is
// past the limit is marked. Numbers only, so it is safe to set as markup
function sigRollSvg(rec) {
	const W = 900, H = 72, pad = 2;
	let x = 0, out = "";
	for (let i = 0; i < SIG_STEPS && rec.ms[i] > 0; i++) {
		const w = rec.ms[i], hz = Math.min(rec.hz[i], SIG_HZ_MAX);
		const over = x + w > SIG_MS_MAX;
		const cls = over ? "sig-r-over" : "sig-r-bar";
		if (hz === 0) out += `<rect class="sig-r-pause" x="${x}" y="${H - 3}" width="${Math.max(w - 2, 1)}" height="3"/>`;
		else {
			const bh = Math.max(4, Math.round((hz / SIG_HZ_MAX) * (H - pad * 2)));
			out += `<rect class="${cls}" x="${x}" y="${H - bh}" width="${Math.max(w - 2, 1)}" height="${bh}" rx="2"/>`;
		}
		x += w;
	}
	const grid = [300, 600].map((g) => `<line class="sig-r-grid" x1="${g}" x2="${g}" y1="0" y2="${H}"/>`).join("");
	return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" focusable="false"><rect class="sig-r-bg" width="${W}" height="${H}" rx="4"/>${grid}${out}</svg>`;
}

let sigAudio = null;
// Plays the chain on the browser's speaker: a sine a step with 2 ms fades, as the radio makes it (sigtone.c)
function sigPlay(rec, btn, t) {
	try {
		sigAudio = sigAudio || new (window.AudioContext || window.webkitAudioContext)();
		const ctx = sigAudio;
		const now = ctx.currentTime + 0.05;
		let at = now;
		for (let i = 0; i < SIG_STEPS && rec.ms[i] > 0; i++) {
			const d = Math.min(rec.ms[i], SIG_MS_MAX) / 1000;
			if (rec.hz[i] > 0) {
				const o = ctx.createOscillator(), g = ctx.createGain();
				o.frequency.value = Math.min(rec.hz[i], SIG_HZ_MAX);
				g.gain.setValueAtTime(0, at);
				g.gain.linearRampToValueAtTime(0.25, at + 0.002);
				g.gain.setValueAtTime(0.25, Math.max(at + 0.002, at + d - 0.002));
				g.gain.linearRampToValueAtTime(0, at + d);
				o.connect(g).connect(ctx.destination);
				o.start(at);
				o.stop(at + d + 0.01);
			}
			at += d;
		}
		btn.disabled = true;
		setTimeout(() => { btn.disabled = false; }, Math.max(100, (at - now) * 1000 + 100));
	} catch {
		btn.textContent = t("editor.sig.no_audio");
	}
}

// --- Problems tab ---

function problemsTab(p) {
	if (!p.length) return notice(t("editor.problems.none"), "ok");
	const dups = p.filter((x) => x.code === "duplicate" && x.table === "channels").length;
	const fix = dups ? h("div", { class: "ed-actions" }, button(t("editor.names.fix"), () => {
		let n = 0;
		change(t("editor.names.fix"), () => ((n = uniqueChannelNames(S.model, null)) ? undefined : false));
		say(t("editor.names.renamed", { n }), "ok");
	}), h("span", { class: "small muted" }, t("editor.names.fix_help"))) : "";
	const rows = p.map((x) => {
		const what = x.item ? (x.item.number ? `${t(`editor.tab.${x.table}`)} ${x.item.number} · ${x.item.name}` : `${t(`editor.tab.${x.table}`)} · ${x.item.name}`) : t(`editor.tab.${x.table === "general" ? "radio" : x.table}`);
		const go = x.item ? button(t("editor.problems.show"), () => {
			show(x.table);
			S.grid?.g.focusRow(x.item);
		}, { quiet: true }) : button(t("editor.problems.show"), () => show(x.table === "general" ? "radio" : x.table), { quiet: true });
		return h("tr", {}, h("td", {}, h("span", { class: `badge ${x.level === "error" ? "badge-bad" : "badge-testing"}` }, t(`editor.level.${x.level}`))),
			h("td", {}, what), h("td", {}, t(`editor.problem.${x.code}`, { ...x.params, field: x.field ? t(`editor.field.${x.field}`) : "" })), h("td", {}, go));
	});
	return h("div", {}, fix, h("div", { class: "table-wrap" }, h("table", { class: "data" }, h("tbody", {}, ...rows))));
}

// --- Files ---

async function openPicked(name, bytes) {
	try {
		const f = await openFile(name, bytes);
		if (f.kind === "image") {
			load(decode(f.image), name.replace(/\.[^.]+$/, ""));
			say(t("editor.opened", { name }), "ok");
		} else if (f.kind === "converted") {
			// another firmware's codeplug (a stock radio's backup, say): converted, never shown as raw bytes
			load(decode(f.image), name.replace(/\.[^.]+$/, ""));
			const c = f.counts;
			diag.note("codeplug converted", { from: f.from, ...c, notes: f.notes });
			say(t("editor.converted", { name, format: t(`editor.format.${f.from}`), channels: c.channels, zones: c.zones, contacts: c.contacts, rxLists: c.rxLists }),
				f.notes.length ? "warn" : "ok");
			if (f.notes.length) {
				dialog(t("editor.converted_left_out"), [h("ul", {}, ...f.notes.map((x) => h("li", {}, t(`editor.qdmr.note.${x.code}`, { n: x.n }))))],
					null, null, () => {}, { cancel: t("editor.close") });
			}
		} else if (f.kind === "foreign") {
			diag.note("codeplug not readable", { format: f.format, size: bytes.length });
			say(f.format === "tyt-uv380-rdt" ? t("editor.err.foreign_rdt") : t("editor.err.foreign", { format: t(`editor.format.${f.format}`) }), "bad");
		} else {
			const handled = await extensions.openText(f, name, api());
			if (!handled) say(t("editor.err.unknown_file", { name }), "bad");
		}
	} catch (e) {
		const rec = diag.error("open file", e, { name, size: bytes?.length });
		say(e instanceof FileError ? t(`editor.err.${e.code}`, { name }) : t("editor.err.open_failed", { error: e.message }), "bad", { report: rec });
	}
}

function saveFile(kind) {
	const errors = problems().filter((p) => p.level === "error");
	if (errors.length) return say(t("editor.err.fix_first", { n: errors.length }), "bad");
	const img = encode(S.model);
	// keys (channel-modes.md 8) go into a file only when the user turns them on for this export
	const n = countSecrets(img.bytes);
	if (!n) return saveImage(kind, img);
	const box = h("input", { type: "checkbox", id: "keep-secrets" });
	dialog(t("editor.secrets.title"), [h("p", {}, t("editor.secrets.text", { n })),
		h("div", { class: "form-row form-check" }, h("label", { for: "keep-secrets" }, t("editor.secrets.include")), box)],
	t("editor.save"), (close) => {
		close();
		if (!box.checked) withoutSecrets(img.bytes);
		saveImage(kind, img);
	});
}

function saveImage(kind, img) {
	if (kind === "tftp") {
		download("codeplug.bin", tftpBytes(img, iddbEnd(S.conn?.radio)));
		say(t("editor.saved_tftp"), "info");
		return;
	}
	download(`${datedName(S.fileName)}.bin`, saveBytes(img));
	S.dirty = false;
	refresh();
	draftSoon();
}

function newCodeplug() {
	const go = () => {
		load(empty(), "codeplug");
		clearDraft();
	};
	if (S.dirty) confirmDialog(t("editor.new_confirm"), t("editor.new"), go);
	else go();
}

// --- Radio ---

async function connect() {
	// a connection whose port went away (a radio unplugged, or restarted after a write) is made again: kept, every
	// later read or write went to nothing and failed with no answer
	if (S.conn?.transport.lost) {
		diag.note("radio connection lost: connecting again");
		await dropConnection();
	}
	if (S.conn) return S.conn;
	let stream, cable = false;
	if (S.sim) {
		// #sim-compact: firmware that reads a format C ID database; &release=vYY.M: a radio that runs that release;
		// &git_time=N: a build of a commit from that time (Unix seconds)
		const hash = location.hash;
		S.fake = S.fake || new FakeCpsRadio({ board: "DM-1701", image: CodeplugImage.blank().bytes, foreign: hash === "#sim-foreign",
			// #sim-modes: firmware that runs every channel mode the editor knows (modes.js)
			features: hash.startsWith("#sim-compact") ? "FM,DMR,IDDB_COMPACT" : hash.startsWith("#sim-modes") ? "FM,DMR,DMR_TRUNK,P25,P25_TRUNK,NXDN" : "FM,DMR", release: hash.match(/[#&]release=([\w.]+)/)?.[1],
			gitTime: Number(hash.match(/[#&]git_time=(\d+)/)?.[1]) || 0 });
		stream = S.fake.stream();
	} else {
		if (!serialSupported()) throw new TransportError("no_serial");
		// one chooser for both links: the radio's own USB port, or a programming cable, told apart by the port's USB ID.
		// A port granted before where RadioFoundry answers needs no chooser. A radio in USB network mode is asked for
		// its serial port first, where WebUSB reaches it (netmode.js); it goes back when it restarts. The wait is short:
		// the chooser below must still open in this click
		await toSerial({ http: false, ms: CLICK_WAIT_MS });
		const known = await knownRadioPort([RFOUNDRY_USB, ...CABLES]);
		let port = known?.port;
		if (!port) {
			try {
				port = await serialApi().requestPort({ filters: [RFOUNDRY_USB, ...CABLES] });
			} catch (e) {
				if (e?.name !== "NotFoundError") throw e;
				say(t("editor.connect.none"), "warn");
				// the message says a radio in network mode isn't listed: the radio's own page switches it where
				// WebUSB couldn't (netmode.js). A tab, so from a click
				const go = button(t("flash.net.switch"), async () => {
					go.disabled = true;
					const r = await toSerial();
					say(t(r.back ? "flash.net.switched" : "flash.net.switch_unseen"), r.back ? "info" : "warn");
				});
				messages.firstChild?.append(h("p", {}, go), h("p", { class: "small" }, t("flash.net.not_secure")));
				return null;
			}
		}
		const info = port.getInfo?.() || {};
		cable = !(info.usbVendorId === RFOUNDRY_USB.usbVendorId && info.usbProductId === RFOUNDRY_USB.usbProductId);
		diag.note(known ? "port known" : "port chosen", { cable, ...info });
		stream = known?.stream || await SerialStream.open(port);
	}
	const tr = new CpsSerial(stream, { cable });
	try {
		const { radio, probe } = await tr.identify(S.radios);
		diag.note("radio found", { radio: radio.id, board: probe.board, git: probe.git, features: probe.features });
		// dbKnown: the radio's ID database is the model's (read or written since the model was loaded)
		S.conn = { transport: tr, radio: sizedRadio(tr), probe, image: null, uid: null, cable, dbKnown: false };
		return S.conn;
	} catch (e) {
		await tr.close();
		throw e;
	}
}

// The radio as radios.json has it, its codeplug's room cut to what this one says it has (transport.js end), so the ID
// database is sized for it
function sizedRadio(tr) {
	const r = tr.radio, cp = r.codeplug;
	return tr.end < cp.end - cp.base ? { ...r, codeplug: { ...cp, end: cp.base + tr.end } } : r;
}

// live: a radio was connected when it failed. The browser names a port that vanishes mid-transfer (the radio restarting,
// the cable pulled) like a chooser closed with no radio picked: then it is a disconnection to say, not a choice (v0.4.5)
function radioError(e, live = false) {
	if (live && noDeviceChosen(e)) return t("flash.err.disconnected") + (e?.message ? ` (${e.message})` : "");
	if (e instanceof TransportError) {
		const p = { ...e.params };
		if (typeof p.addr === "number") p.addr = `0x${p.addr.toString(16).toUpperCase()}`;
		return t(`editor.radio_err.${e.code}`, p);
	}
	if (e instanceof FastError && e.status === "no answer") return t("editor.radio_err.no_answer");
	if (noDeviceChosen(e)) return null;	// the user closed the port chooser
	// the browser's own serial errors (a port another program holds, a radio unplugged): what to do, then its words
	const key = browserErrorKey(e);
	if (key) return `${t(key)} (${e.message})`;
	return t("editor.radio_err.other", { error: e?.message || String(e) });
}

// A failure with a radio: into the log and the console with what was being done, then shown with the way to report it
async function fail(stage, e) {
	const rec = diag.error(stage, e);
	const live = !!S.conn;
	await dropConnection();
	const msg = radioError(e, live);
	if (msg) say(msg, "bad", { report: rec });
}

// A radio fresh from its original firmware may still hold that firmware's data where RadioFoundry keeps its settings: it then
// refuses every write (settings-store.md 5). Offer to prepare it, then claim a foreign ID database range; true when the
// radio can take the write
async function ensureStorage(c) {
	if (c.storage?.region === "ours" && (!c.storage.rangeForeign || c.rangeTried)) return true;
	c.storage = await c.transport.storage();
	diag.note("storage region", c.storage);
	if (c.storage?.region === "foreign" && !await claimRegion(c)) return false;
	if (c.storage?.region === "ours" && c.storage.rangeForeign && !c.rangeTried) {
		// the ID database's range holds foreign data: claimed without asking, as the flasher does after an update; until
		// then the radio offers the database less room. One try a connection, so a range that won't mount isn't erased
		// again before every write
		c.rangeTried = true;
		const done = await c.transport.claimStorage().catch(() => false);
		diag.note("storage range claim", { done });
		c.storage = { ...c.storage, rangeForeign: !done };
	}
	return true;
}

// The settings region, after the user agrees; c.storage read again after it, since the range reads as ours only once
// the region is. False when the user declines
async function claimRegion(c) {
	const go = await new Promise((resolve) => {
		let ok = false;
		dialog(t("editor.storage.title"), [h("p", {}, t("editor.storage.text", { radio: c.radio.name })), h("p", {}, t("editor.storage.text2"))],
			t("editor.storage.prepare"), (close) => { ok = true; close(); }, () => resolve(ok));
	});
	if (!go) return false;
	const done = await withProgress(t("editor.storage.preparing", { radio: c.radio.name }), async (bar) => {
		bar.set(0, 1);
		return c.transport.claimStorage();
	});
	diag.note("storage claim", { done });
	if (!done) throw new TransportError("storage_claim_failed");
	c.storage = (await c.transport.storage()) ?? { region: "ours" };
	say(t("editor.storage.done", { radio: c.radio.name }), "ok");
	c.prepared = true;	// said again with the write's outcome, which replaces this message
	return true;
}

async function withProgress(title, fn) {
	const bar = progressBar();
	const ctrl = new AbortController();
	const d = dialog(title, [bar.el], null, null, () => ctrl.abort(), { cancel: t("editor.stop") });
	try {
		return await fn(bar, ctrl.signal);
	} finally {
		d.close();
	}
}

// One radio operation at a time. Connecting shows no dialog while it probes (up to 2 s), so a second click on Read
// started a second connection to the same port: it failed with "The port is already open", and its failure dropped
// the first connection too
let radioBusy = false;
async function exclusive(fn) {
	if (radioBusy) return diag.note("radio busy: click ignored");
	radioBusy = true;
	try {
		return await fn();
	} finally {
		radioBusy = false;
	}
}

// The radio on the line now. A write sends only the bytes that differ from c.image, so c.image must be this radio's:
// a programming cable stays open while one radio is swapped for the next, and the bytes the last one had are not the
// new one's. A different chip UID, or none (firmware that doesn't say), drops c.image and the write reads first
async function onLine(c) {
	const uid = await c.transport.who(S.radios);
	c.radio = sizedRadio(c.transport);
	if (c.image && (!uid || uid !== c.uid)) {
		diag.note("radio changed: read before write", { was: c.uid, now: uid });
		c.image = null;
		c.dbKnown = false;
		S.areaSource = null;
	}
	// this radio's bytes from an earlier session (files.js): only with the fast protocol, which trusts a block of it
	// only where the radio's CRC matches; the CPS would trust it whole
	if (uid !== c.cacheUid) {
		const bytes = uid && c.transport.fast ? await loadRadioImage(uid) : null;
		c.cache = bytes ? new CodeplugImage(bytes) : null;
		c.cacheUid = uid;
		if (c.cache) diag.note("radio image from an earlier session", { bytes: bytes.length });
	}
	c.uid = uid;
}

// The radio's bytes as now known kept for the next session; the ID database's from the cache when this session
// didn't read it (the fast protocol checks each block anyway)
function keepRadioImage(c) {
	if (!c.uid || !c.transport.fast || !c.image) return;
	let img = c.image;
	if (!c.dbKnown && c.cache) {
		img = c.image.clone();
		for (const [a, b] of iddbRanges(c.cache)) {
			img.ensure(b);
			img.bytes.set(c.cache.bytes.subarray(a, b), a);
		}
	}
	c.cache = img.clone();
	saveRadioImage(c.uid, c.cache.bytes);
}

// The offer to convert a format N database to C, after a read: at most once in 12 hours for each radio model,
// whatever the answer (a converted database isn't offered again anyway)
const CONVERT_QUIET = 12 * 3600 * 1000;

function convertDue(radio) {
	const key = `rfoundry-editor-iddb-convert:${radio}`;
	try {
		if (Date.now() - Number(localStorage.getItem(key) || 0) < CONVERT_QUIET) return false;
		localStorage.setItem(key, String(Date.now()));
	} catch { /* without storage the offer comes after every read */ }
	return true;
}

// A read of the ID database expected to take this long or longer (seconds) is offered, not made
const IDDB_ASK = 20;

function askIddb(c, db, bytes, seconds) {
	return new Promise((done) => {
		let yes = false;
		dialog(t("editor.iddb_read.title"), [h("p", {}, t("editor.iddb_read.text", { radio: c.radio.name, n: db.count,
			size: kb(bytes), time: duration(seconds) })), h("p", {}, t("editor.iddb_read.skip_help"))],
		t("editor.iddb_read.read"), (close) => {
			yes = true;
			close();
		}, () => done(yes), { cancel: t("editor.iddb_read.skip") });
	});
}

const kb = (n) => n >= 1e6 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`;

function duration(s) {
	return s < 90 ? t("editor.about_seconds", { n: Math.ceil(s / 5) * 5 }) : t("editor.about_minutes", { n: Math.round(s / 60) });
}

// The ID database a read skipped, read now into the codeplug (the DMR ID Database tab's button)
// The radio on the line holds the codeplug last read from it (img): its regions read again and compared
async function sameCodeplug(c, img) {
	const now = await withProgress(t("editor.reading", { radio: c.radio.name }), (bar, signal) =>
		c.transport.read({ iddb: false, signal, cache: img, progress: (n, total) => bar.set(n, total) }));
	const at = (x, a, b) => x.bytes.subarray(a, Math.min(b, x.bytes.length));
	return EDITOR_REGIONS.every(([a, b]) => equal(at(now, a, b), at(img, a, b)));
}

function readSkippedIddb() {
	return exclusive(async () => {
		const c = S.conn;
		try {
			if (!c?.image || !S.iddbSkipped || S.iddbChanged) return;
			const [was, known] = [c.image, c.dbKnown];
			await onLine(c);
			// firmware that doesn't give its chip UID: the codeplug read again (with the fast protocol only the blocks that
			// changed move) and unchanged is the same radio
			if (!c.image && !c.uid && await sameCodeplug(c, was)) {
				c.image = was;
				c.dbKnown = known;
			}
			if (!c.image) return say(t("editor.iddb_read.swapped"), "warn");
			// the header from the radio, not from c.image: a write since the read left the model's erased header there
			const img = await withProgress(t("editor.reading_iddb", { radio: c.radio.name }), async (bar, signal) =>
				c.transport.readIddb(await c.transport.readIddbHeader({ signal }), { signal, cache: c.image,
					progress: (n, total) => bar.set(n, total) }));
			// the database's bytes into the codeplug being edited (its other edits kept) and into the radio's as last read
			if (dbHeader(img.bytes)) {
				for (const [a, b] of iddbRanges(img)) {
					for (const dst of [S.model.base, c.image]) {
						dst.ensure(b);
						dst.bytes.set(img.bytes.subarray(a, b), a);
					}
				}
			}
			S.model.iddb = dbHeader(S.model.base.bytes);
			c.dbKnown = true;
			keepRadioImage(c);
			S.iddbSkipped = null;
			diag.note("iddb read", { bytes: img.bytes.length });
			refresh();
			draftSoon();
		} catch (e) {
			await fail("read ID database", e);
		}
	});
}

async function readRadio() {
	const go = () => exclusive(async () => {
		try {
			diag.note("read: connecting");
			const c = await connect();
			diag.note("read: connected", { radio: c?.radio?.id ?? null });
			if (!c) return;
			await onLine(c);
			diag.note("read: radio on line");
			// the ID database can be megabytes: its header first, and a long read of it offered, not made. Then one read
			// (one progress bar) of the codeplug and, when wanted, the database
			// a database known from this session, or from an earlier one's image with the same header: only changed blocks move
			const head = await c.transport.readIddbHeader();
			const cached = (!!c.image && c.dbKnown) || (!!c.cache && equal(c.cache.bytes.subarray(IDDB_HEADER[0], IDDB_HEADER[1]),
				head.bytes.subarray(IDDB_HEADER[0], IDDB_HEADER[1])));
			const db = dbHeader(head.bytes);
			const dbBytes = c.transport.iddbBytes(head);
			const rate = c.rate || (c.cable ? 9000 : 30000);
			const seconds = cached ? 0 : Math.ceil(dbBytes / rate);
			const readDb = dbBytes > 0 && (seconds < IDDB_ASK || await askIddb(c, db, dbBytes, seconds));
			diag.note("read: reading", { dbBytes, readDb, cached });
			const t0 = performance.now(), moved = c.transport.moved;
			// the header just read serves as the cache for its own block on a first read
			const img = await withProgress(t("editor.reading", { radio: c.radio.name }), (bar, signal) =>
				c.transport.read({ iddb: readDb, signal, cache: c.image || c.cache || head, progress: (n, total) => bar.set(n, total) }));
			// how fast this radio and cable read, for the next estimate (a read from the cache says nothing): by the bytes
			// that crossed the link, not the progress, which also counts blank blocks the fast protocol skips. A read of a
			// few blocks is mostly round trips: too few to tell
			const took = c.transport.moved - moved;
			if (!c.image && took >= 65536) c.rate = took / Math.max(0.25, (performance.now() - t0) / 1000);
			diag.note("read done", { bytes: img.bytes.length, iddb: readDb, dbBytes, seconds });
			c.image = img.clone();
			c.dbKnown = !db || readDb;
			keepRadioImage(c);
			if (db && !readDb) {
				// the model without the database (its header erased): a write leaves the radio's as it is
				img.bytes.fill(0xFF, IDDB_HEADER[0], IDDB_HEADER[1]);
			}
			diag.note("read: decoding");
			load(decode(img), `${c.radio.id}-codeplug`, { fromRadio: true });
			diag.note("read: loaded", { channels: S.model.channels.length });
			S.iddbSkipped = db && !readDb ? { count: db.count, bytes: dbBytes, seconds } : null;
			if (S.iddbSkipped) refresh();
			say(t("editor.read_done", { radio: c.radio.name, channels: S.model.channels.length, contacts: S.model.contacts.length }), "ok");
			// the database's format against what this radio's firmware reads (iddb-compact.md 6)
			const fmt = S.model.iddb?.format;
			if (fmt === "C" && !c.transport.compact) {
				S.iddbChanged = true;
				say(t("editor.iddb.old_radio_reads_none"), "warn");
			} else if (fmt === "N" && c.transport.compact && convertDue(c.radio.id)) {
				confirmDialog(t("editor.iddb.upgrade", { radio: c.radio.name }), t("editor.iddb.convert"), upgradeIddb,
					{ onClose: () => offerUpdate(c) });
				return;
			}
			offerUpdate(c);
		} catch (e) {
			await fail("read codeplug", e);
		}
	});
	diag.note("read: clicked", { dirty: S.dirty, busy: radioBusy });
	if (S.dirty) confirmDialog(t("editor.read_confirm"), t("editor.read"), go);
	else go();
}

// Features a newer release may add that change what the editor can do with the radio, with what each gains
const UPDATE_GAINS = ["CPS_FAST", "IDDB_COMPACT", "DMR_TRUNK", "P25", "P25_TRUNK", "NXDN"];
let releaseList = null;

// After a read: a newer release for this radio (releases.json, updateFor), offered once per tab for each radio, running
// build and release
async function offerUpdate(c) {
	const v = c.transport.probe?.version || {};
	const gitTime = Number(v.git_time) || 0;
	if (!v.release && !gitTime) return;
	if (!releaseList) {
		try {
			releaseList = (await (await fetch(`${ROOT}data/releases.json`)).json()).releases || [];
		} catch {
			return;
		}
	}
	const rel = updateFor(releaseList, c.radio.id, v.release, gitTime);
	if (!rel) return;
	// a release by its name, any other build by its commit and that commit's date
	const running = v.release || t("editor.update.build", { git: v.git, date: fmtDate(new Date(gitTime * 1000), { dateStyle: "medium" }) });
	const key = `rfoundry-editor-update:${c.radio.id}:${v.release || v.git}:${rel.version}`;
	try {
		if (sessionStorage.getItem(key)) return;
		sessionStorage.setItem(key, "1");
	} catch { /* without storage the offer comes after every read */ }
	const has = String(c.transport.probe.features || "").split(",");
	const gains = UPDATE_GAINS.filter((f) => String(rel.features || "").split(",").includes(f) && !has.includes(f));
	diag.note("update offered", { running: v.release || v.git, release: rel.version, gains });
	const body = [h("p", {}, t("editor.update.text", { radio: c.radio.name, version: rel.version, running }))];
	if (gains.length) body.push(h("p", {}, t("editor.update.gains")), h("ul", {}, ...gains.map((f) => h("li", {}, t(`editor.update.gain.${f}`)))));
	dialog(t("editor.update.title"), body, t("editor.update.go"), async (close) => {
		// the flasher's tab needs the port: this one lets go of it (opened first, in the click, so no popup blocker stops it)
		window.open(`${HOME}flash/index.html#update`, "_blank", "noopener");
		close();
		if (S.conn === c) await dropConnection();
	}, () => {}, { cancel: t("editor.update.later") });
}

function writeRadio() {
	return exclusive(planWrite);
}

async function planWrite() {
	setCurrentRadio(menuRadioOf(S.conn?.radio?.id) || menuRadio);
	fillKeyDefaults(menuRadioOf(S.conn?.radio?.id) || menuRadio);
	const errors = problems().filter((p) => p.level === "error");
	if (errors.length) {
		say(t("editor.err.fix_first", { n: errors.length }), "bad");
		return show("problems");
	}
	let stage = "connect";
	try {
		const c = await connect();
		if (!c) return;
		stage = "prepare radio";
		if (!await ensureStorage(c)) return;
		// the startup picture fitted to this radio's screen when it was made for another (v0.3)
		const fitted = fitBootImage(S.model, c.radio.id);
		if (fitted) change(t("editor.boot.fitted", { radio: c.radio.name }), () => {
			S.model.general = { ...S.model.general, bootImage: fitted };
		});
		stage = "encode codeplug";
		const file = encode(S.model);
		stage = "check radio";
		await onLine(c);
		if (!c.image) {
			stage = "read before write";
			c.image = await withProgress(t("editor.comparing", { radio: c.radio.name }), (bar, signal) =>
				c.transport.read({ iddb: false, signal, progress: (n, total) => bar.set(n, total) }));
		}
		// the ID database goes when it was edited, or when this radio's may differ: a file or draft opened since, or
		// another radio on the cable. The fast protocol then sends only its blocks that differ
		const iddb = S.iddbChanged || (!!dbHeader(file.bytes) && !c.dbKnown);
		// a compact database to a radio that reads only format N goes as format N (iddb-compact.md 6)
		let older = null;
		if (iddb && dbHeader(file.bytes)?.format === "C" && !c.transport.compact) older = convertDb(file, "N", { end: c.transport.end });
		// a database past this radio's room (a file or draft made for a bigger radio, or built with no radio chosen) is
		// never sent: it is offered cut to fit, or removed
		if (iddb && !older && idDbEnd(file.bytes) > c.transport.end) return offerFit(c);
		stage = "plan write";
		// the same codeplug with this radio's own name, ID and boot text kept, and what each would send
		// (compared byte for byte: two plans can send the same number of bytes. The second is planned only when there
		// is something to keep: each plan is a pass over every block's CRC)
		// An opened file (including a restored draft) is a replacement, not an edit of this radio's keys.
		// Using its bytes as a merge baseline silently drops unchanged channel tags and trunking systems.
		areaForWrite(file.bytes, c.image.bytes, S.areaSource === c ? S.model.base?.bytes : null);
		const kept = keepIdentity(file, c.image);
		const differs = IDENTITY.some(([a, b]) => kept.bytes.subarray(a, b).some((x, i) => x !== file.bytes[a + i]));
		const plans = { file: await c.transport.plan(file, c.image, { iddb, cache: c.cache }) };
		plans.kept = differs ? await c.transport.plan(kept, c.image, { iddb, cache: c.cache }) : plans.file;
		let keep = keepPref() && differs;
		const choice = () => (keep ? { want: kept, ...plans.kept } : { want: file, ...plans.file });
		diag.note("write plan", { bytes: choice().bytes, sectors: choice().plan.length, iddb, keep });
		const prepared = c.prepared ? `${t("editor.storage.done", { radio: c.radio.name })} ` : "";
		c.prepared = false;
		// by the plan, not its bytes: a block written blank counts no bytes
		if (!choice().plan.length) return say(prepared + t("editor.write_nothing", { radio: c.radio.name }), "ok");
		const summary = h("p", {});
		const summarize = () => {
			const { bytes } = choice();
			const text = [t("editor.write_summary", { radio: c.radio.name, bytes: fmtNum(bytes), seconds: estimate(bytes, c.cable, choice().blocks) })];
			// no database in the file: its header goes erased, and the radio's database with it
			if (iddb) text.push(dbHeader(file.bytes) ? t(c.transport.fast ? "editor.write_iddb_fast" : "editor.write_iddb", { n: dbHeader(file.bytes).count }) : t("editor.write_iddb_erase"));
			if (older) text.push(t("editor.write_iddb_older"));
			if (older?.dropped) text.push(t("editor.write_iddb_cut", { dropped: fmtNum(older.dropped) }));
			summary.textContent = text.join(" ");
		};
		summarize();
		const body = [summary];
		// offered only when the radio's identity differs from the file's: otherwise there's nothing to keep
		if (differs) {
			const g = decodeGeneral(c.image.bytes), none = t("editor.keep_identity_none");
			const box = h("input", { type: "checkbox", checked: keep, onchange: () => {
				keep = box.checked;
				keepPref(keep);
				summarize();
			} });
			body.push(h("label", {}, box, " ", t("editor.keep_identity")),
				h("p", { class: "small muted" }, t("editor.keep_identity_help", { name: g.radioName || none, id: g.dmrId || none })));
		}
		// The user's acknowledgment, before every write: transmit outside the amateur bands and power limits are theirs
		const ack = h("input", { type: "checkbox" });
		body.push(h("div", { class: "notice warn tx-notice" },
			h("h3", {}, t("editor.txnotice.title")),
			...["asis", "cert", "power", "emergency", "liability"].map((k) => h("p", { class: "small" }, t(`editor.txnotice.${k}`))),
			h("label", { class: "check" }, ack, " ", h("strong", {}, t("editor.txnotice.accept")))));
		const d = dialog(t("editor.write"), body, t("editor.write"), (close) => {
			if (!ack.checked) return;
			close();
			diag.note("transmit notice accepted", {});
			writeChosen(c, choice(), iddb, prepared);
		});
		const go = d.querySelector(".confirm-actions button:last-child");
		go.disabled = true;
		ack.addEventListener("change", () => { go.disabled = !ack.checked; });
	} catch (e) {
		await fail(stage, e);
	}
}

// The ID database rewritten in format C for a radio that reads it, as one undoable change; Write to Radio sends it
function upgradeIddb() {
	let r = null;
	change(t("editor.iddb.convert"), () => {
		r = convertIddb(S.model, "C", iddbEnd(S.conn?.radio));
		return r ? undefined : false;
	});
	if (!r) return;
	S.iddbChanged = true;
	say(t("editor.iddb.converted", { n: r.count }), "ok");
}

// The ID database cut to the names this radio has room for, or removed when the editor can't read its records, as
// one undoable change; then the write starts again
function offerFit(c) {
	const db = S.model.iddb;
	const cut = db?.format === "N" || db?.format === "C";
	const label = t(cut ? "editor.iddb.fit" : "editor.rid.remove_db");
	confirmDialog(t("editor.iddb.too_big", { n: fmtNum(db?.count ?? 0), radio: c.radio.name }), label, () => {
		let r = null;
		change(label, () => {
			if (cut) r = fitIddb(S.model, c.transport.end);
			else eraseIddb(S.model);
		});
		S.iddbChanged = true;
		if (r) say(t("editor.iddb.fitted", { n: fmtNum(r.count), dropped: fmtNum(r.dropped) }), "warn");
		writeRadio();
	});
}

// Whether the last write kept the radio's own identity: remembered in this browser for the next radio
function keepPref(v) {
	const k = "rfoundry-editor-keep-identity";
	try {
		if (v === undefined) return localStorage.getItem(k) === "1";
		localStorage.setItem(k, v ? "1" : "0");
	} catch {
		// private mode: not remembered
	}
	return !!v;
}

function writeChosen(c, { want }, iddb, prepared) {
	return exclusive(async () => {
		let step = "write codeplug";
		try {
			const res = await withProgress(t("editor.writing", { radio: c.radio.name }), async (bar, signal) => {
				// the CPS rewrites the whole codeplug with a database; the fast protocol checks every block's CRC itself
				const r = await c.transport.write(want, iddb && !c.transport.fast ? null : c.image, { iddb, signal, cache: c.cache, progress: (n, total) => bar.set(n, total, t("editor.progress.write")) });
				step = "verify codeplug";
				await c.transport.verify(want, r.plan, { progress: (n, total) => bar.set(n, total, t("editor.progress.verify")) });
				step = "finish write";
				await c.transport.finish();
				return r;
			});
			diag.note("write done", { bytes: res.bytes, sectors: res.sectors });
			c.image = want.clone();
			if (iddb) c.dbKnown = true;
			keepRadioImage(c);
			S.iddbChanged = false;
			S.model.base = want;
			S.areaSource = c;
			S.model.iddb = dbHeader(want.bytes);	// format N when it went to a radio that reads only that
			S.dirty = false;
			refresh();
			say(prepared + t("editor.write_done", { radio: c.radio.name, bytes: fmtNum(res.bytes) }), "ok");
		} catch (e) {
			await fail(step, e);
		}
	});
}

async function dropConnection() {
	if (!S.conn) return;
	S.lastRadioImage = S.conn.image || S.lastRadioImage;	// a bug report can still offer it
	await S.conn.transport.close();
	S.conn = null;
	refresh();
}

// --- Undo ---

function undo() {
	if (S.history.undo(S.model) !== null) {
		S.dirty = true;
		refresh();
		draftSoon();
	}
}

function redo() {
	if (S.history.redo(S.model) !== null) {
		S.dirty = true;
		refresh();
		draftSoon();
	}
}

document.addEventListener("keydown", (e) => {
	if (!(e.ctrlKey || e.metaKey) || e.target.closest("input, select, textarea, dialog")) return;
	const k = e.key.toLowerCase();
	if (k === "z" && !e.shiftKey) {
		e.preventDefault();
		undo();
	} else if ((k === "z" && e.shiftKey) || k === "y") {
		e.preventDefault();
		redo();
	}
});

// --- Dialogs ---

function dialog(title, body, okLabel, onOk, onClose = () => {}, { cancel = t("editor.cancel"), primary = true } = {}) {
	const d = h("dialog", { class: "confirm editor-dialog" });
	const close = () => d.close();
	const acts = h("div", { class: "confirm-actions" }, button(cancel, close));
	if (okLabel) acts.append(button(okLabel, () => onOk(close), { primary }));
	d.append(h("h2", {}, title), ...body, acts);
	d.addEventListener("close", () => {
		d.remove();
		onClose();
	});
	document.body.append(d);
	d.showModal();
	return d;
}

function confirmDialog(text, okLabel, onOk, { onClose = () => {}, ...opts } = {}) {
	return dialog(okLabel, [h("p", {}, text)], okLabel, (close) => {
		close();
		onOk();
	}, onClose, opts);
}

// --- What other modules (CSV, YAML, contacts) get from the page ---

function api() {
	return {
		get model() { return S.model; },
		t, h, button, notice, say, change, load, refresh, download, dialog, confirmDialog,
		get fileName() { return S.fileName; },
		get tab() { return S.tab; },
		show,
		get radio() { return S.conn?.radio || null; },
		// whether the connected radio reads a format C ID database; null without a radio
		get compact() { return S.conn ? S.conn.transport.compact : null; },
		upgradeIddb,
		get radios() { return S.radios; },
		root: ROOT,
		markIddb() {
			S.iddbChanged = true;
			S.iddbSkipped = null;
		},
		// the radio's ID database when a read skipped it ({count, bytes, seconds}), and reading it now
		get iddbSkipped() { return S.iddbSkipped; },
		readSkippedIddb,
		encode: () => encode(S.model),
		decode, numberAll,
	};
}

// --- Start ---

// What a bug report says about the editor: no names, callsigns or IDs (automatic error reports carry it too)
function reportContext() {
	const c = S.conn, m = S.model;
	return {
		sim: S.sim,
		radio: c ? { id: c.radio?.id, board: c.probe?.board, git: c.probe?.git, features: c.probe?.features, codec: c.probe?.codec, cable: c.cable, storage: c.storage?.region } : null,
		codeplug: m ? { channels: m.channels.length, zones: m.zones.length, contacts: m.contacts.length, iddb: m.iddb?.count || 0,
			dirty: S.dirty, iddbChanged: S.iddbChanged, errors: problems().filter((p) => p.level === "error").length } : null,
		tab: S.tab,
	};
}

// What the user may add to a report: the codeplug being edited and the one last read from the radio
function reportCodeplug(image) {
	const copy = image.clone();
	withoutSecrets(copy.bytes);
	return saveBytes(copy);
}

function reportFiles() {
	const out = [];
	if (S.model) out.push({ name: "codeplug-edited.bin", label: t("report.attach_codeplug"), data: () => reportCodeplug(encode(S.model)) });
	const radio = S.conn?.image || S.lastRadioImage;
	if (radio) out.push({ name: "codeplug-radio.bin", label: t("report.attach_radio"), data: () => reportCodeplug(radio) });
	return out;
}

async function start() {
	initReporting({ tool: "editor", context: reportContext, attachments: reportFiles });
	await loadPrefs();
	// The administrator code, asked when RX Only is turned off outside the amateur bands (guard.js)
	// Nothing shows as it is typed, not even dots, and the cursor stays put (as a Linux password prompt): the box gives
	// away neither the code's digits nor how many there are. Three wrong codes lock it for good (guard.js); then the
	// same blank box asks for the master reset code
	const waitText = (sec) => {
		const hh = Math.floor(sec / 3600), mm = Math.ceil((sec % 3600) / 60);
		return hh ? `${hh} h ${mm} min` : `${Math.max(1, mm)} min`;
	};
	setAdminPrompt(async () => {
		const st = await adminStatus();
		let master = st.locked;
		const code = h("input", { type: "password", class: "admin-code", autocomplete: "off", spellcheck: "false", maxlength: "64",
			"aria-label": t(master ? "editor.admin.master" : "editor.admin.code") });
		const label = h("label", {}, t(master ? "editor.admin.master" : "editor.admin.code"));
		const lead = h("p", {}, t(master ? "editor.admin.locked" : "editor.admin.lead"));
		const note = h("p", { class: "small" }, st.wait_s ? t("editor.admin.master_wait", { time: waitText(st.wait_s) }) : "");
		dialog(t("editor.admin.title"), [lead, h("div", { class: "form-row form-inline" }, label, code), note],
			t("editor.admin.unlock"), async (close) => {
				const typed = code.value;
				code.value = "";
				if (master) {
					const r = await tryMasterCode(typed);
					if (r.ok) {
						master = false;
						lead.textContent = t("editor.admin.lead");
						label.textContent = t("editor.admin.code");
						note.textContent = t("editor.admin.reset_done");
					} else note.textContent = r.wait_s ? t("editor.admin.master_wait", { time: waitText(r.wait_s) }) : t("editor.admin.master_wrong");
				} else {
					const r = await tryAdminCode(typed);
					if (r.ok) {
						close();
						say(t("editor.admin.unlocked"), "ok");
						return;
					}
					if (r.locked) {
						master = true;
						lead.textContent = t("editor.admin.locked");
						label.textContent = t("editor.admin.master");
						note.textContent = "";
					} else note.textContent = t("editor.admin.wrong");
				}
				code.focus();
			});
		setTimeout(() => code.focus(), 0);
	});
	// The buttons and the tabs stay under the page header while the tab's content scrolls (JARFF)
	const top = h("div", { class: "ed-top" }, h("div", { class: "ed-head" }, toolbar, status), tabs);
	root.replaceChildren(top, messages, view);
	const header = document.querySelector(".site-header");
	const under = () => root.style.setProperty("--ed-top", `${header?.offsetHeight || 0}px`);
	under();
	addEventListener("resize", under);
	try {
		const r = await fetch(`${ROOT}data/radios.json`);
		S.radios = (await r.json()).radios || [];
	} catch {
		S.radios = [];
	}
	const draft = await loadDraft();
	// A codeplug that stopped the page the last time it was opened (the browser's "Aw, Snap"): not opened again by
	// itself. The page offers it as a file, to open again, or a new codeplug (v0.4.1)
	const OPENING = "rfc.draft_opening";
	let stuck = false;
	try {
		stuck = !!localStorage.getItem(OPENING);
	} catch {
		// storage blocked: no guard
	}
	const restore = () => {
		try {
			localStorage.setItem(OPENING, String(Date.now()));
		} catch {
			// no guard
		}
		load(decode(imageFrom(draft.bytes)), draft.name || "codeplug");
		S.dirty = !!draft.dirty;
		refresh();
		say(t("editor.draft_restored", { time: fmtDate(new Date(draft.at), { dateStyle: "medium", timeStyle: "short" }) }), "info");
		// It drew and the page lived on: the guard comes off. Also when the page is closed or reloaded before then
		// (JARFF): a page the browser stopped never gets to say goodbye, so only that leaves the guard
		const opened = () => {
			removeEventListener("pagehide", opened);
			try {
				localStorage.removeItem(OPENING);
			} catch {
				// nothing
			}
		};
		addEventListener("pagehide", opened);
		setTimeout(opened, 1500);
	};
	if (draft?.bytes && stuck) {
		draftHeld = true;
		load(empty(), "codeplug");
		const when = fmtDate(new Date(draft.at), { dateStyle: "medium", timeStyle: "short" });
		const n = h("div", { class: "notice warn" },
			h("p", {}, t("editor.draft_stuck", { time: when })),
			h("div", { class: "form-inline" },
				button(t("editor.draft_stuck_save"), () => download(`${datedName(draft.name || "codeplug")}-restore.bin`, draft.bytes)),
				button(t("editor.draft_stuck_open"), () => {
					n.remove();
					draftHeld = false;
					restore();
				}, { quiet: true }),
				button(t("editor.draft_stuck_new"), async () => {
					n.remove();
					draftHeld = false;
					try {
						localStorage.removeItem(OPENING);
					} catch {
						// nothing
					}
					await clearDraft();
				}, { quiet: true })));
		messages.prepend(n);
	} else if (draft?.bytes) restore();
	else load(empty(), "codeplug");
	if (!serialSupported() && !S.sim) say(t("editor.no_serial"), "info");
	if (S.sim) say(t("editor.sim"), "info");
}

start();

export { S, refLabel };
