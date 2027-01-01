// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// DMR network talkgroup lists for the Codeplug Editor's contacts: BrandMeister (its API: {"91": "World-wide", ...}),
// TGIF (Pi-Star's list: "TG Number,TG Name"), and a list file of the user's ("id,name" CSV, or Pi-Star's TGList
// "id;option;name;description"). Lists come as [{id, name}], numbers 1 to 16777215, file order.

export const NETWORKS = [
	{ id: "bm", name: "BrandMeister", url: "https://api.brandmeister.network/v2/talkgroup", prefix: "" },
	{ id: "tgif", name: "TGIF", url: "https://www.pistar.uk/downloads/TGList_TGIF.txt", prefix: "" },
	// Pi-Star's AnyTone talkgroup files ("No.","Radio ID","Name","Call Type","Call Alert"): JARFF v0.2.5
	{ id: "freedmr", name: "FreeDMR", url: "https://www.pistar.uk/downloads/anytone/download_freedmrtalkgrops.php", prefix: "" },
	{ id: "dmrplus", name: "DMR+", url: "https://www.pistar.uk/downloads/anytone/download_dmrplustalkgroups.php", prefix: "" },
];

const ok = (id) => Number.isInteger(id) && id > 0 && id <= 0xFFFFFF;

// Any of the formats above, as [{id, name}]
export function parseTalkgroupList(text) {
	const s = String(text ?? "").trim();
	if (!s) return [];
	if (s.startsWith("{")) {
		try {
			const j = JSON.parse(s);
			return Object.entries(j).map(([k, v]) => ({ id: Number(k), name: String(typeof v === "object" && v ? v.Name ?? v.name ?? "" : v).trim() })).filter((x) => ok(x.id));
		} catch {
			return [];
		}
	}
	if (s.startsWith("[")) {
		try {
			return JSON.parse(s).map((x) => ({ id: Number(x.id ?? x.tg ?? x.talkgroup), name: String(x.name ?? x.Name ?? "").trim() })).filter((x) => ok(x.id));
		} catch {
			return [];
		}
	}
	const out = [];
	const lines = s.split(/\r?\n/);
	// An AnyTone CPS talkgroup file: "No.","Radio ID","Name","Call Type",... (private calls left out)
	const head = lines[0].split(",").map((x) => x.trim().replace(/^"|"$/g, "").toLowerCase());
	const idCol = head.indexOf("radio id");
	if (idCol >= 0) {
		const nameCol = head.indexOf("name"), typeCol = head.indexOf("call type");
		for (const line of lines.slice(1)) {
			const parts = line.split(",").map((x) => x.trim().replace(/^"|"$/g, "").trim());
			const id = Number(parts[idCol]);
			if (!ok(id)) continue;
			if (typeCol >= 0 && /private/i.test(parts[typeCol] || "")) continue;
			out.push({ id, name: nameCol >= 0 ? parts[nameCol] || "" : "" });
		}
		return out;
	}
	for (const line of lines) {
		const l = line.trim();
		if (!l || l.startsWith("#")) continue;
		const semi = l.includes(";");
		const parts = (semi ? l.split(";") : l.split(",")).map((x) => x.trim().replace(/^"|"$/g, ""));
		const id = Number(parts[0]);
		if (!ok(id)) continue;	// a header row
		// Pi-Star: id;option;name;description (option 0: a talkgroup; 1 reflector and 2 private are left out)
		if (semi && parts.length >= 3) {
			if (parts[1] && parts[1] !== "0") continue;
			out.push({ id, name: parts[2] || parts[3] || "" });
		} else {
			out.push({ id, name: parts[1] || "" });
		}
	}
	return out;
}

// The network's list: straight from the site, else through the JARFF launcher's relay
export async function fetchNetwork(net) {
	const tries = [net.url, `/x/?u=${encodeURIComponent(net.url)}`];
	let last = null;
	for (const u of tries) {
		try {
			const r = await fetch(u, { cache: "no-store" });
			if (!r.ok) {
				last = new Error(`HTTP ${r.status}`);
				continue;
			}
			const list = parseTalkgroupList(await r.text());
			if (list.length) return list;
			last = new Error("empty");
		} catch (e) {
			last = e;
		}
	}
	throw last || new Error("unreachable");
}

// The talkgroups most used on the US side of these networks, most used first: offered first in the picker ("Popular
// first"). Worldwide, North America, USA, the TAC talkgroups, the parrot, then the US state talkgroups (3100 plus the
// state's FIPS code) and the best known nets
const US_STATES_TG = [48, 6, 12, 36, 17, 42, 39, 13, 37, 26, 34, 51, 53, 4, 47, 25, 18, 29, 24, 55, 8, 27, 45, 1, 22, 21, 41, 40, 9,
	49, 19, 32, 5, 28, 20, 35, 31, 16, 54, 15, 33, 23, 30, 44, 10, 46, 38, 2, 11, 50, 56].map((f) => 3100 + f);
export const POPULAR = {
	bm: [91, 93, 3100, 9990, 310, 311, 312, 313, 314, 315, 316, 317, 318, 319, ...US_STATES_TG, 31665, 3160, 3166, 3169, 3172, 3174,
		3175, 3177, 3181, 1776, 31088, 31010, 98003, 9],
	tgif: [31665, 9990, 1776, 31337, 3100, 91, 93, 310, ...US_STATES_TG, 8951, 9],
	freedmr: [91, 93, 3100, 9990, ...US_STATES_TG, 9],
	dmrplus: [1, 3, 13, 310, 3100, 9990, 9],
};
