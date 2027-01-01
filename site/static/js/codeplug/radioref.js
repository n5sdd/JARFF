// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Copyright (c) 2026 Stephen Davidson (RadioReference import)
// A RadioReference.com CSV download into the editing model (model.js), added to what is there. Two kinds of file:
//   frequencies: a county, agency or conventional download (Frequency Output, Frequency Input, Alpha Tag, Description,
//     PL Tone, Mode, Tag, ...): FM, FMN, P25 and DMR rows become channels, in zones named after their category or
//     tag (or the file), up to 80 channels each
//   talkgroups: a trunked system's talkgroup download (Decimal, Hex, Alpha Tag, Mode, Description, Tag, Category):
//     each talkgroup not marked encrypted becomes a group contact
// Every imported channel is receive only unless it is an amateur row and the caller allows transmitting there: most of
// what RadioReference lists (public safety, business, federal) is not a place this radio may transmit. Rows the radio
// can't use are counted in the notes: a mode it doesn't receive (trunked control channels, NXDN, analog trunking,
// D-STAR, ...), a frequency outside its bands, an encrypted talkgroup. Headers are matched by their words, not their
// order, so both of RadioReference's layouts (and a file saved again by a spreadsheet) are read. The column names come
// from RadioReference's database pages and downloads, not from any other program's source.

import { parse } from "./csv.js";
import { newChannel, newContact, assignNumbers } from "./model.js";
import { LIMITS } from "./records.js";
import { parseTone } from "./fields.js";
import { setKind } from "./channelmodes.js";
import { NAC_DEFAULT } from "./mode_p25.js";
import { RADIOS } from "./library.js";

export class RadioRefError extends Error {
	constructor(code, params = {}) {
		super(code);
		this.code = code;
		this.params = params;
	}
}

// The bands the radios this importer is for all receive (Hz, upper end exclusive): VHF and UHF. A radio's own are in
// library.js RADIOS (the DM-32UV adds the air band)
export const RX_BANDS = [[136000000, 174000000], [400000000, 480000000]];
export const inBands = (hz, bands = RX_BANDS) => bands.some(([lo, hi]) => hz >= lo && hz < hi);
const AIR = [118000000, 137000000];
// The amateur bands a transmission may use (47 CFR 97.301, the ones in these radios' range): the firmware's rule for
// P25 (core/radio/radio_bands.h radio_ham_band), here for every amateur row
export const hamBand = (hz) => (hz >= 144000000 && hz <= 148000000) || (hz >= 222000000 && hz <= 225000000) || (hz >= 420000000 && hz <= 450000000);

const norm = (h) => String(h ?? "").trim().toLowerCase().replace(/[^a-z0-9/ ]/g, "").replace(/\s+/g, " ");

// The column of the first header matching one of the tests, or -1
function column(head, ...tests) {
	for (const t of tests) {
		const i = head.findIndex((h) => (typeof t === "string" ? h === t : t.test(h)));
		if (i >= 0) return i;
	}
	return -1;
}

function layout(head) {
	const h = head.map(norm);
	const freq = {
		out: column(h, "frequency output", "frequency out", "output", "frequency", /^freq(uency)?$/, /output/),
		in: column(h, "frequency input", "frequency in", "input", /input/),
		alpha: column(h, "alpha tag", /alpha/),
		desc: column(h, "description", /descr/),
		toneOut: column(h, "tone out", "pl tone", "tone", "tone/nac", /tone out/, /pl tone/, /^tone/),
		toneIn: column(h, "tone in", /tone in/),
		mode: column(h, "mode"),
		tag: column(h, "tag", "function tag", /tag$/),
		cat: column(h, "agency/category", "category", /agency|category/),
		call: column(h, "fcc callsign", "callsign", "call sign", /call ?sign/),
	};
	const tg = {
		dec: column(h, "decimal", "dec", /^dec/),
		hex: column(h, "hex"),
		alpha: freq.alpha, desc: freq.desc, mode: freq.mode, tag: freq.tag, cat: column(h, "category", /category/),
	};
	if (tg.dec >= 0 && tg.alpha >= 0 && freq.out < 0) return { kind: "talkgroups", cols: tg };
	// "Frequency" alone is the output; a talkgroup file has no frequency column
	if (freq.out >= 0 && (freq.alpha >= 0 || freq.desc >= 0) && freq.mode >= 0) return { kind: "frequencies", cols: freq };
	return null;
}

// "frequencies", "talkgroups" or null: the Codeplug Editor's Open File uses it to pick this importer
export function radioRefKind(text) {
	const head = parse(text)[0] || [];
	return layout(head)?.kind ?? null;
}

const mhz = (s) => {
	const v = Number(String(s ?? "").replace(/[^0-9.]/g, ""));
	return Number.isFinite(v) && v > 0 ? Math.round(v * 1e5) * 10 : null;
};

// A RadioReference tone cell: "118.8 PL", "D023 N", "023 DPL", "NAC 293", "293 NAC", "CC1", "CSQ"
export function parseRrTone(text) {
	const s = String(text ?? "").trim().toUpperCase();
	if (!s || /^(CSQ|NONE|UNK|N\/A|-)$/.test(s)) return { tone: "" };
	let m = /^NAC\s*([0-9A-F]{3})$|^([0-9A-F]{3})\s*NAC$/.exec(s);
	if (m) return { nac: parseInt(m[1] || m[2], 16) };
	m = /^CC\s*(\d{1,2})$|^(\d{1,2})\s*CC$/.exec(s);
	if (m) return { cc: Number(m[1] || m[2]) };
	m = /^D?(\d{3})\s*(N|I|R)?\s*(DPL|DCS)?$/.exec(s);
	if (m && (s.startsWith("D") || m[3])) return { tone: parseTone(`D${m[1]}${m[2] === "I" || m[2] === "R" ? "I" : "N"}`) };
	m = /^(\d{2,3}(?:\.\d)?)\s*(PL|HZ)?$/.exec(s);
	if (m) return { tone: parseTone(m[1]) };
	return { tone: null };
}

const AMATEUR = /amateur|\bham\b|ares|races|skywarn/i;

function shorten(name, note) {
	if (name.length <= LIMITS.name) return name;
	note("shortened");
	return name.slice(0, LIMITS.name).trimEnd();
}

// Add the file's rows to m. allowHamTx: amateur rows whose transmit frequency is in an amateur band may transmit.
// radio: "dm32", "dm1701" or "db25d" (library.js RADIOS: its bands; the DM-32UV takes air band AM rows too). Returns
// {kind, counts, notes}; throws RadioRefError("not_radioref") for a file of another layout and
// RadioRefError("empty", {notes}) when nothing fits
// zones: put the channels in zones by category too (off: the user makes their own). only: for a talkgroup file, the
// talkgroup numbers to add (a Set; null: all). A channel the codeplug already has (same frequencies, mode and
// tone, color code or NAC) is not added again; a talkgroup is, from another system, unless one of the same number and
// name is there
export function importRadioRef(m, text, fileName = "RadioReference", { allowHamTx = false, radio = null, bands = null, zones = false, only = null } = {}) {
	bands = bands || (radio && RADIOS[radio] ? RADIOS[radio].rx : RX_BANDS);
	const rows = parse(text);
	const lay = layout(rows[0] || []);
	if (!lay) throw new RadioRefError("not_radioref");
	const notes = new Map();
	const note = (code, n = 1) => notes.set(code, (notes.get(code) || 0) + n);
	const cell = (r, i) => (i >= 0 ? String(r[i] ?? "").trim() : "");
	const body = rows.slice(1).filter((r) => r.some((c) => String(c).trim()));
	const base = fileName.replace(/\.[^.]*$/, "").replace(/[_-]+/g, " ").trim() || "RadioReference";
	const result = lay.kind === "talkgroups" ? talkgroups(m, body, lay.cols, cell, note, only) :
		frequencies(m, body, lay.cols, cell, note, base, allowHamTx, bands, zones);
	const out = [...notes].map(([code, n]) => ({ code, n }));
	if (!result.total) throw new RadioRefError("empty", { kind: lay.kind, notes: out });
	return { kind: lay.kind, counts: result, notes: out };
}

// What makes two channels the same for the importer: kind or mode, frequencies, and the tone, color code or NAC
export function channelKey(c) {
	const nac = c.params && c.params.rxNac != null ? c.params.rxNac : "";
	return [c.kind || 0, c.mode, c.rxHz, c.txHz, c.bw ?? "", c.rxTone ?? "", c.txTone ?? "", c.mode === "dmr" && !c.kind ? c.colorCode : "", nac].join("|");
}

function frequencies(m, body, c, cell, note, base, allowHamTx, bands, wantZones) {
	const made = [];
	const have = new Set(m.channels.map(channelKey));
	for (const r of body) {
		const rxHz = mhz(cell(r, c.out));
		if (!rxHz) {
			note("bad_frequency");
			continue;
		}
		if (!inBands(rxHz, bands)) {
			note("outside_band");
			continue;
		}
		const mode = cell(r, c.mode).toUpperCase();
		const air = rxHz >= AIR[0] && rxHz < AIR[1];
		const kind = mode === "FM" ? "fm" : mode === "FMN" || mode === "NFM" ? "nfm" : /^P25/.test(mode) || mode === "P25" ? "p25" :
			mode === "DMR" ? "dmr" : mode === "AM" && air ? "air" : null;
		if (!kind) {
			note(/^(AM|USB|LSB|CW)$/.test(mode) ? "mode_analog" : "mode");
			continue;
		}
		const inHz = mhz(cell(r, c.in));
		const txHz = inHz && inBands(inHz, bands) ? inHz : rxHz;
		const tOut = parseRrTone(cell(r, c.toneOut));
		const tIn = c.toneIn >= 0 ? parseRrTone(cell(r, c.toneIn)) : tOut;
		const cat = cell(r, c.cat), tag = cell(r, c.tag), desc = cell(r, c.desc);
		const ham = AMATEUR.test(`${cat} ${tag} ${desc}`) && hamBand(txHz);
		// The alpha tag; else the station's call sign (a ham repeater's often has only that), the description, the
		// frequency
		const name = shorten(cell(r, c.alpha) || cell(r, c.call).toUpperCase() || desc || `${(rxHz / 1e6).toFixed(4)}`, note);
		const ch = newChannel({ name, rxHz, txHz, rxOnly: !(allowHamTx && ham), colorCode: 1, timeslot: 1, contact: null });
		if (kind === "air") {
			// The air band: an FM record, receive only, that the radio receives in AM (model.js listenBand)
			Object.assign(ch, { mode: "fm", bw: 25, rxOnly: true, txHz: rxHz, rxTone: "", txTone: "" });
		} else if (kind === "fm" || kind === "nfm") {
			if (tOut.tone === null || tIn.tone === null) note("bad_tone");
			// RadioReference's tone column is what the repeater sends (we listen for it); Tone In, when there, what it
			// wants to hear (we send it). With one column, it is both, as for most repeaters
			Object.assign(ch, { mode: "fm", bw: kind === "fm" ? 25 : 12.5, rxTone: tOut.tone || "", txTone: tIn.tone || "" });
		} else if (kind === "dmr") {
			Object.assign(ch, { mode: "dmr", colorCode: tOut.cc ?? 1, rxTone: "", txTone: "" });
			if (tOut.cc === undefined) note("dmr_cc");
		} else {
			// P25 conventional: kind 2 on the channel-mode layer, its NAC from the tone column
			Object.assign(ch, { mode: "dmr", rxTone: "", txTone: "" });
			setKind(m, ch, 2);
			const nac = tOut.nac ?? NAC_DEFAULT;
			if (ch.params) Object.assign(ch.params, { rxNac: nac, txNac: tIn.nac ?? nac });
			if (tOut.nac === undefined) note("p25_nac");
		}
		const key = channelKey(ch);
		if (have.has(key)) {
			note("duplicate_channel");
			continue;
		}
		have.add(key);
		made.push({ ch, zone: cat || tag || base });
	}
	if (!made.length) return { total: 0 };
	// Channels after the ones there: as many as there is room for
	const room = LIMITS.channels - m.channels.length;
	if (made.length > room) {
		note("too_many_channels", made.length - Math.max(room, 0));
		made.length = Math.max(room, 0);
	}
	m.channels.push(...made.map((x) => x.ch));
	assignNumbers(m.channels, LIMITS.channels);
	if (!wantZones) return { total: made.length, channels: made.length, zones: 0 };
	// Zones by category, in file order, 80 channels each ("Fire", "Fire 2"); a zone name already in use gets a number
	const names = new Set(m.zones.map((z) => z.name));
	const groups = new Map();
	for (const x of made) {
		if (!groups.has(x.zone)) groups.set(x.zone, []);
		groups.get(x.zone).push(x.ch);
	}
	let zones = 0;
	for (const [zname, chans] of groups) {
		for (let i = 0; i < chans.length; i += LIMITS.zoneChannels) {
			if (m.zones.length >= LIMITS.zones) {
				note("too_many_zones");
				break;
			}
			let name = zname.slice(0, LIMITS.name).trimEnd();
			for (let n = 2; names.has(name); n++) {
				const sfx = ` ${n}`;
				name = zname.slice(0, LIMITS.name - sfx.length).trimEnd() + sfx;
			}
			names.add(name);
			m.zones.push({ name, channels: chans.slice(i, i + LIMITS.zoneChannels), slot: null });
			zones++;
		}
	}
	return { total: made.length, channels: made.length, zones };
}

// A talkgroup file's rows: [{id, name, desc, cat, tag, enc}], file order; bad numbers left out
export function talkgroupRows(text) {
	const rows = parse(text);
	const lay = layout(rows[0] || []);
	if (!lay || lay.kind !== "talkgroups") return null;
	const c = lay.cols;
	const cell = (r, i) => (i >= 0 ? String(r[i] ?? "").trim() : "");
	const out = [];
	for (const r of rows.slice(1)) {
		let id = Number(cell(r, c.dec).replace(/[^0-9]/g, ""));
		if (!(id > 0) && c.hex >= 0) id = parseInt(cell(r, c.hex), 16);
		if (!(id > 0) || id > 0xFFFFFF) continue;
		out.push({ id, name: cell(r, c.alpha), desc: cell(r, c.desc), cat: cell(r, c.cat), tag: cell(r, c.tag), enc: cell(r, c.mode).toUpperCase().includes("E") });
	}
	return out;
}

// Group contacts for talkgroups [{id, name}] after the codeplug's. One of the same number and name already there isn't
// added again; the same number under another name (another system's) is. Returns {added, skipped, full, contacts}
export function addTalkgroupContacts(m, list) {
	const have = new Set(m.contacts.filter((x) => x.type === "group").map((x) => `${x.id}|${x.name}`));
	const made = [];
	let skipped = 0;
	for (const t of list) {
		const name = (t.name || t.desc || `TG ${t.id}`).slice(0, LIMITS.name).trimEnd();
		const k = `${t.id}|${name}`;
		if (have.has(k)) {
			skipped++;
			continue;
		}
		have.add(k);
		made.push(newContact({ name, id: t.id, type: "group", timeslot: 0 }));
	}
	const room = Math.max(LIMITS.contacts - m.contacts.length, 0);
	const full = Math.max(made.length - room, 0);
	made.length = Math.min(made.length, room);
	m.contacts.push(...made);
	assignNumbers(m.contacts, LIMITS.contacts);
	return { added: made.length, skipped, full, contacts: made };
}

function talkgroups(m, body, c, cell, note, only) {
	const list = [];
	for (const r of body) {
		let id = Number(cell(r, c.dec).replace(/[^0-9]/g, ""));
		if (!(id > 0) && c.hex >= 0) id = parseInt(cell(r, c.hex), 16);
		if (!(id > 0) || id > 0xFFFFFF) {
			note("bad_id");
			continue;
		}
		if (only && !only.has(id)) continue;
		const mode = cell(r, c.mode).toUpperCase();
		if (mode.includes("E")) {
			note("encrypted");
			continue;
		}
		const name = cell(r, c.alpha) || cell(r, c.desc) || `TG ${id}`;
		if (name.length > LIMITS.name) note("shortened");
		list.push({ id, name });
	}
	const r = addTalkgroupContacts(m, list);
	if (r.skipped) note("duplicate", r.skipped);
	if (r.full) note("too_many_contacts", r.full);
	return { total: r.added, contacts: r.added };
}
