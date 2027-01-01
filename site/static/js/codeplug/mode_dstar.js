// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// The D-STAR mode module of the Codeplug Editor (docs/spec/dstar-codeplug.md): kind 104 (0x68) on the channel-mode
// layer (channelmodes.js). A channel holds UR, RPT1 and RPT2; the radio-wide record MY call sign, its suffix and the
// text message. Bytes to fields and back, and the fields the pages show, as data (core/dstar/dstar_codeplug.c).

import { grow } from "./modebytes.js";

export const CALL = 8, SFX = 4, TEXT = 20, FLAG_MINE = 0x01;
const CALL_RE = /^[0-9A-Z /]{0,8}$/;
const SFX_RE = /^[0-9A-Z /]{0,4}$/;
const TEXT_RE = /^[\x20-\x7e]{0,20}$/;

const getField = (b, at, n, re) => {
	let s = "";
	for (let i = 0; i < n && b && at + i < b.length && b[at + i] !== 0; i++) s += String.fromCharCode(b[at + i]);
	s = s.replace(/ +$/, "");
	return re.test(s) ? s : "";
};
const putField = (v, at, n, s) => {
	v.fill(0, at, at + n);
	for (let i = 0; i < s.length && i < n; i++) v[at + i] = s.charCodeAt(i);
};
const up = (s) => String(s ?? "").toUpperCase().replace(/\s+$/, "");
// RPT1 and RPT2 as the air carries them: the call sign padded so its module letter is the 8th character
// ("W1XYZ B" -> "W1XYZ  B", "N0CALL B" stays: its B is already 8th), which is how hotspots and repeaters compare them (v0.4.4)
export function padRpt(v) {
	const s = up(v).trim();
	const m = /^([0-9A-Z/]{3,7})\s+([A-Z])$/.exec(s);
	return m ? m[1].padEnd(7, " ") + m[2] : s;
}
const MODULE_RE = /^[0-9A-Z/]{3,7} *[A-Z]$/;

// --- Channel (2): UR, RPT1, RPT2, flags ---

export function decodeChan(b) {
	return { ur: getField(b, 0, CALL, CALL_RE) || "CQCQCQ", rpt1: getField(b, CALL, CALL, CALL_RE), rpt2: getField(b, 2 * CALL, CALL, CALL_RE),
		mineOnly: ((b && b[3 * CALL]) & FLAG_MINE) !== 0 };
}

export function encodeChan(p, prev = null) {
	const v = grow(prev, 3 * CALL + 1);
	putField(v, 0, CALL, up(p.ur) || "CQCQCQ");
	putField(v, CALL, CALL, padRpt(p.rpt1));
	putField(v, 2 * CALL, CALL, padRpt(p.rpt2));
	v[3 * CALL] = p.mineOnly ? FLAG_MINE : 0;
	return v;
}

// --- The radio-wide record (1): MY, suffix, text; no call sign = no D-STAR transmit ---

export function decodeRadio(b) {
	return { my: getField(b, 0, CALL, CALL_RE), suffix: getField(b, CALL, SFX, SFX_RE), text: getField(b, CALL + SFX, TEXT, TEXT_RE) };
}

export function encodeRadio(s, prev = null) {
	const my = up(s.my).trim();
	if (!my && !String(s.text ?? "").trim()) return null;
	const v = grow(prev, CALL + SFX + TEXT);
	putField(v, 0, CALL, my);
	putField(v, CALL, SFX, up(s.suffix).trim());
	putField(v, CALL + SFX, TEXT, String(s.text ?? "").replace(/[^\x20-\x7e]/g, "").slice(0, TEXT));
	return v;
}

const callField = (key, label, help) => ({ key, label, type: "text", maxLength: CALL, help });

export const dstarKind = {
	id: 104,
	feature: "DSTAR",
	systemType: null,
	contacts: false,
	ownFreqs: true,
	defaultTx: true,
	recordFields: [],
	flags: {},
	newParams: () => ({ ur: "CQCQCQ", rpt1: "", rpt2: "", mineOnly: false }),
	decode: decodeChan,
	// Stored RPT1 / RPT2 not yet in the air's form ("W1XYZ B" from before v0.4.4): the save writes them padded
	stale(b) {
		const d = decodeChan(b);
		return [d.rpt1, d.rpt2].some((r) => r && padRpt(r) !== r);
	},
	encode: encodeChan,
	fields: () => [
		callField("ur", "editor.dstar.ur", "editor.dstar.ur_help"),
		callField("rpt1", "editor.dstar.rpt1", "editor.dstar.rpt1_help"),
		callField("rpt2", "editor.dstar.rpt2", "editor.dstar.rpt2_help"),
		{ key: "mineOnly", label: "editor.dstar.mine", type: "select", options: () => [[false, "editor.dstar.mine_all"], [true, "editor.dstar.mine_only"]] },
	],
	// (channel, its D-STAR fields, problem), as channelmodes.js calls a kind's check
	validate(c, p, problem) {
		for (const k of ["ur", "rpt1", "rpt2"]) if (!CALL_RE.test(up(p?.[k]))) problem.err(k, "dstar_call");
		const r1 = padRpt(p?.rpt1), r2 = padRpt(p?.rpt2);
		if (!!r1 !== !!r2) problem.warn("rpt2", "dstar_rpt_pair");
		// Hotspots (MMDVMHost) and repeaters take a call only with RPT1 their call sign and module, RPT2 with G
		else if (!r1) problem.warn("rpt1", "dstar_no_rpt");
		else {
			if (r1.length !== 8 || !MODULE_RE.test(r1)) problem.warn("rpt1", "dstar_rpt_module");
			if (r2.length !== 8 || r2[7] !== "G") problem.warn("rpt2", "dstar_rpt_gateway");
		}
	},
	settings: {
		key: "dstar",
		decode: decodeRadio,
		encode: encodeRadio,
		fields: [
			{ key: "my", label: "editor.dstar.my", type: "text", maxLength: CALL, help: "editor.dstar.my_help" },
			{ key: "suffix", label: "editor.dstar.suffix", type: "text", maxLength: SFX, help: "editor.dstar.suffix_help" },
			{ key: "text", label: "editor.dstar.text", type: "text", maxLength: TEXT, help: "editor.dstar.text_help" },
		],
		validate(s, problem) {
			if (!CALL_RE.test(up(s?.my))) problem.err("my", "dstar_my");
			// MY is the call sign alone: a module letter after a space belongs to RPT1, on the channel (v0.4.5)
			else if (/^[0-9A-Z/]{3,7} +[A-Z]$/.test(up(s?.my).trim())) problem.warn("my", "dstar_my_module");
			if (!SFX_RE.test(up(s?.suffix))) problem.err("suffix", "dstar_sfx");
		},
	},
};
