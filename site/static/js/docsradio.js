// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// JARFF: the User Manual's "Your radio" picker. With a radio chosen, the Radio Reference shows
// that radio's chapter only, and a table with a column or a row for each radio shows the chosen one's. Without a choice
// the radios' chapters stay closed. The installer's radio is the first choice (flasher/app.js writes RADIO_KEY).

export const RADIO_KEY = "rfc.radio";

// id: the board (the installer's); anchor: the radio's heading in docs/user/23-radios.md; names: how tables name the radio
const RADIOS = [
	{ id: "dm32", anchor: "baofeng-dm-32uv", names: ["DM-32UV"] },
	{ id: "dm1701", anchor: "baofeng-dm-1701", names: ["DM-1701", "RT84"] },
	{ id: "db25d", anchor: "radioddity-db25-d-pro", names: ["DB25-D PRO", "DB25-D"] },
	{ id: "dm1801pro", anchor: "baofeng-dm-1801-pro", names: ["DM-1801 PRO", "DM-1801"] },
	{ id: "dm36", anchor: "baofeng-dm-36", names: ["DM-36"] },
	{ id: "d578uv", anchor: "anytone-at-d578uv", names: ["AT-D578UV"] },
	{ id: "d578uva", anchor: "anytone-at-d578uv-at32", names: ["AT-D578UV (AT32)"] },
	{ id: "gd88", anchor: "radioddity-gd-88", names: ["GD-88"] },
	{ id: "md380", anchor: "tyt-md-380", names: ["MD-380", "MD-390", "RT3"] },
	{ id: "mduv380", anchor: "tyt-md-uv380", names: ["MD-UV380", "MD-UV390", "RT3S"] },
	{ id: "md9600", anchor: "tyt-md-9600", names: ["MD-9600", "RT90"] },
	{ id: "rt10", anchor: "retevis-rt10", names: ["RT10"] },
];
// Pages about one radio only: left out of the side menu for every other one
const ONE_RADIO = { "18-moving-from-stock-md380.html": "md380", "19-moving-from-stock-dm32.html": "dm32" };

// The radio a table's cell names ("Baofeng DM-1701", "MD-380, MD-390, RT3"), or null
export function radioOfName(text) {
	const first = text.split(",")[0].replace(/^\s*(Baofeng|TYT|Radioddity|AnyTone|Retevis)\s+/i, "").trim().toUpperCase();
	return RADIOS.find((r) => r.names.some((n) => n.toUpperCase() === first)) || null;
}

// Every heading of the second level that names a radio, with what follows it up to the next such level
function chapters(body) {
	const out = [];
	let cur = null;
	const walk = body.querySelector(":scope > div[lang]") || body;	// a page shown in English on another language's site
	for (const el of walk.children) {
		if (el.tagName === "H2") {
			const radio = RADIOS.find((r) => r.anchor === el.id);
			cur = radio ? { radio, parts: [] } : null;
			if (cur) out.push(cur);
		} else if (el.matches("nav.prev-next, p.muted.small")) cur = null;
		cur?.parts.push(el);
	}
	return out;
}

function filterTable(table, chosen) {
	for (const cell of table.querySelectorAll("th, td")) cell.hidden = false;
	for (const row of table.rows) row.hidden = false;
	if (!chosen) return;
	const head = [...(table.tHead?.rows[0]?.cells || [])];
	const columns = head.map((c) => radioOfName(c.textContent));
	if (columns.some((r) => r === chosen)) {
		for (const row of table.rows)
			[...row.cells].forEach((c, i) => { if (columns[i] && columns[i] !== chosen) c.hidden = true; });
	}
	const rows = [...(table.tBodies[0]?.rows || [])].map((row) => [row, radioOfName(row.cells[0]?.textContent || "")]);
	if (rows.some(([, r]) => r === chosen))
		for (const [row, r] of rows) if (r && r !== chosen) row.hidden = true;
}

export function initDocsRadio() {
	const pick = document.getElementById("docs-radio");
	const body = document.querySelector(".doc-body");
	if (!pick || !body) return;
	const found = chapters(body);
	const hidden = (id) => {
		const el = id && document.getElementById(id);
		return !!el && found.some((c) => c.radio.id !== pick.value && c.parts.some((p) => p === el || p.contains(el)));
	};
	const apply = () => {
		const chosen = RADIOS.find((r) => r.id === pick.value) || null;
		for (const c of found) for (const el of c.parts) el.hidden = c.radio !== chosen;
		for (const table of body.querySelectorAll("table")) filterTable(table, chosen);
		for (const a of document.querySelectorAll(".doc-toc a[href^='#']"))
			a.parentElement.hidden = hidden(decodeURIComponent(a.hash.slice(1)));
		for (const a of document.querySelectorAll(".doc-side li a")) {
			const only = ONE_RADIO[a.getAttribute("href").split("/").pop()];
			a.parentElement.hidden = !!(only && chosen && chosen.id !== only && !a.hasAttribute("aria-current"));
		}
		const note = document.getElementById("docs-radio-note");
		if (note) note.hidden = !!chosen || !found.length;
	};
	// A link to a place in a radio's chapter chooses that radio
	const follow = () => {
		const id = decodeURIComponent(location.hash.slice(1));
		const el = id && document.getElementById(id);
		const c = el && found.find((x) => x.parts.some((p) => p === el || p.contains(el)));
		if (!c) return;
		pick.value = c.radio.id;
		apply();
		el.scrollIntoView({ behavior: "instant" });
	};
	let saved = "";
	try { saved = localStorage.getItem(RADIO_KEY) || ""; } catch (e) { /* private mode: not remembered */ }
	if (saved === "gd88b") saved = "gd88";
	if (RADIOS.some((r) => r.id === saved)) pick.value = saved;
	pick.addEventListener("change", () => {
		try { localStorage.setItem(RADIO_KEY, pick.value); } catch (e) { /* private mode: not remembered */ }
		if (hidden(decodeURIComponent(location.hash.slice(1)))) history.replaceState(null, "", location.pathname + location.search);
		apply();
	});
	addEventListener("hashchange", follow);
	apply();
	follow();
}
