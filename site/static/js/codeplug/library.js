// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Copyright (c) 2026 Stephen Davidson (channel library)
// Ready-made channel groups (United States) the Codeplug Editor adds to a codeplug, each as a zone of its own after
// the channels there: FRS, GMRS, MURS, NOAA weather, marine VHF, the air band, national public safety
// interoperability and amateur simplex. Frequencies are the FCC's channel plans (47 CFR Part 95 for FRS, GMRS and
// MURS; Part 80 for marine; Part 87 for aviation; the NIFOG for interoperability).
//
// Transmit: amateur simplex when the user's amateur call sign and acknowledgment are given (hamTx). FRS, GMRS, MURS and marine only when the user accepts responsibility (these radios
// aren't certified for them), FRS, MURS and marine then with each channel's power at most the service's limit (the
// firmware holds the same limits whatever the channel says: core/radio/radio_service.h), GMRS also needing the
// licensee's call sign; otherwise receive only; NOAA, the air band and interoperability never. The power byte is
// the radio's level within the limit (records' qdmr scale: on these five-level radios byte 2k + 1 is level k). A radio
// whose levels have no measured watts (the DB25-D) gets its lowest level, which may be over the limit.
// CB (27 MHz): received in AM, receive only, on the DM-32UV (its FD6818 tunes down to 16 MHz and demodulates AM, as
// for the air band; the firmware receives CB in AM there: core/radio/radio_am.c). Not on the other two.

import { newChannel, assignNumbers } from "./model.js";
import { LIMITS } from "./records.js";

// The radios, their transmit and receive bands and each power level's mW (null: not measured), per band
const DUAL_BAND = [[136000000, 174000000], [400000000, 480000000]];
export const RADIOS = {
	dm32: {
		name: "Baofeng DM-32UV",
		rx: [[26960000, 27410000], [108000000, 136000000], [136000000, 174000000], [400000000, 480000000]],
		levels: (hz) => (hz < 300000000 ? [500, 1000, 2500, 5000, 9000] : [500, 1000, 2500, 5000, 8000]),
	},
	dm1701: { name: "Baofeng DM-1701", rx: [[136000000, 174000000], [400000000, 480000000]], levels: () => [250, 500, 1000, 2500, 5000] },
	db25d: { name: "Radioddity DB25-D Pro", rx: [[136000000, 174000000], [400000000, 480000000]], levels: () => null },
	// Simulation tested only. levels null: the radio names its levels without watts
	d578uv: { name: "AnyTone AT-D578UV / UVA", rx: [[136000000, 174000000], [220000000, 225000000], [400000000, 480000000]],
		levels: (hz) => (hz < 180000000 ? [1000, 10000, 25000, 50000] : hz < 300000000 ? [1000, 10000, 10000, 10000] : [1000, 10000, 25000, 45000]) },
	dm1801pro: { name: "Baofeng DM-1801 Pro", rx: DUAL_BAND, levels: () => [250, 1000, 2500, 4000, 7000] },
	dm36: { name: "Baofeng DM-36", rx: DUAL_BAND, levels: () => null },
	gd88: { name: "Radioddity GD-88", rx: DUAL_BAND, levels: () => [100, 500, 1000, 2500, 5000] },
	md380: { name: "TYT MD-380", rx: DUAL_BAND, levels: () => [100, 500, 1000, 2500, 5000] },
	md9600: { name: "TYT MD-9600", rx: DUAL_BAND,
		levels: (hz) => (hz < 300000000 ? [1000, 2500, 5000, 10000, 20000, 25000, 40000] : [1000, 2500, 5000, 10000, 15000, 25000, 35000]) },
	// The 10 W model's levels: a capped channel stays within its limit on the 5 W models too
	mduv380: { name: "TYT MD-UV380", rx: DUAL_BAND, levels: () => [250, 500, 750, 1000, 2000, 3000, 5000, 10000] },
	rt10: { name: "Radtel RT-10", rx: DUAL_BAND, levels: () => null },
};
export const radioIds = Object.keys(RADIOS);
// A board id as the editor knows a connected radio, else null (the D578UVA shares the D578UV's entry)
export const radioOf = (id) => { const k = id === "d578uva" ? "d578uv" : id; return k && Object.hasOwn(RADIOS, k) ? k : null; };

const inBands = (hz, bands) => bands.some(([lo, hi]) => hz >= lo && hz < hi);
// A GMRS call sign: four letters and three digits (WZZZ999), or the older three letters and four digits
export const gmrsCallValid = (s) => /^[A-Z]{4}\d{3}$|^[A-Z]{3}\d{4}$/.test(String(s ?? "").trim().toUpperCase());

const UNLIMITED = Infinity;
// [name, rx MHz, bandwidth kHz, tx MHz (null: rx), cap mW (null: no limit of its own)]
const ch = (name, rx, bw = 12.5, tx = null, cap = null) => ({ name, rx, bw, tx, cap });
const range = (from, n, step) => Array.from({ length: n }, (_, i) => Math.round((from + i * step) * 1e5) / 1e5);

export const GROUPS = [
	{
		id: "frs", zone: "FRS", tx: "capped", channels: [
			...range(462.5625, 7, 0.025).map((f, i) => ch(`FRS ${i + 1}`, f, 12.5, null, 2000)),
			...range(467.5625, 7, 0.025).map((f, i) => ch(`FRS ${i + 8}`, f, 12.5, null, 500)),
			...range(462.55, 8, 0.025).map((f, i) => ch(`FRS ${i + 15}`, f, 12.5, null, 2000)),
		],
	},
	{
		id: "gmrs", zone: "GMRS", tx: "license", channels: [
			...range(462.5625, 7, 0.025).map((f, i) => ch(`GMRS ${i + 1}`, f, 25, null, 5000)),
			...range(467.5625, 7, 0.025).map((f, i) => ch(`GMRS ${i + 8}`, f, 12.5, null, 500)),
			...range(462.55, 8, 0.025).map((f, i) => ch(`GMRS ${i + 15}`, f, 25, null, UNLIMITED)),
			// Repeater pairs: the repeater's output; its input is 5 MHz up
			...range(462.55, 8, 0.025).map((f, i) => ch(`GMRS ${i + 15}R`, f, 25, Math.round((f + 5) * 1e5) / 1e5, UNLIMITED)),
		],
	},
	{
		id: "murs", zone: "MURS", tx: "capped", channels: [
			ch("MURS 1", 151.82, 12.5, null, 2000), ch("MURS 2", 151.88, 12.5, null, 2000), ch("MURS 3", 151.94, 12.5, null, 2000),
			ch("MURS 4", 154.57, 25, null, 2000), ch("MURS 5", 154.6, 25, null, 2000),
		],
	},
	{
		id: "noaa", zone: "NOAA Weather", tx: "never", channels: [
			[1, 162.55], [2, 162.4], [3, 162.475], [4, 162.425], [5, 162.45], [6, 162.5], [7, 162.525],
		].map(([n, f]) => ch(`WX${n} ${f.toFixed(3)}`, f, 25)),
	},
	{
		id: "marine", zone: "Marine VHF", tx: "capped", channels: [
			["06 Safety", 156.3, 25000], ["09 Calling", 156.45, 25000], ["12 Port Ops", 156.6, 25000], ["13 Bridge", 156.65, 1000],
			["14 Port Ops", 156.7, 25000], ["16 Distress", 156.8, 25000], ["22A USCG", 157.1, 25000], ["67 Bridge", 156.375, 1000],
			["68 Non-Comm", 156.425, 25000], ["69 Non-Comm", 156.475, 25000], ["71 Non-Comm", 156.575, 25000],
			["72 Ship-Ship", 156.625, 25000], ["77 Port Ops", 156.875, 25000], ["78A Non-Comm", 156.925, 25000],
		].map(([n, f, cap]) => ch(`MAR ${n}`, f, 25, null, cap)),
	},
	{
		id: "air", zone: "Air Band", tx: "never", channels: [
			ch("AIR Guard 121.5", 121.5, 25), ch("AIR SAR 123.1", 123.1, 25), ch("AIR A-A 122.75", 122.75, 25),
			ch("AIR A-A 123.45", 123.45, 25), ch("AIR Heli 123.025", 123.025, 25), ch("AIR Unicom 122.8", 122.8, 25),
			ch("AIR Multi 122.9", 122.9, 25), ch("AIR FSS 122.2", 122.2, 25),
		],
	},
	{
		id: "interop", zone: "Interop", tx: "never", channels: [
			ch("VCALL10", 155.7525), ch("VTAC11", 151.1375), ch("VTAC12", 154.4525), ch("VTAC13", 158.7375), ch("VTAC14", 159.4725),
			ch("UCALL40", 453.2125), ch("UCALL40D", 453.2125, 12.5, 458.2125), ch("UTAC41", 453.4625), ch("UTAC41D", 453.4625, 12.5, 458.4625),
			ch("UTAC42", 453.7125), ch("UTAC42D", 453.7125, 12.5, 458.7125), ch("UTAC43", 453.8625), ch("UTAC43D", 453.8625, 12.5, 458.8625),
		],
	},
	{
		id: "ham", zone: "Ham Simplex", tx: "ham", channels: [
			ch("2m Call 146.520", 146.52, 25), ch("2m 146.550", 146.55, 25), ch("2m 146.580", 146.58, 25),
			ch("2m 147.420", 147.42, 25), ch("2m 147.450", 147.45, 25), ch("2m 147.480", 147.48, 25),
			ch("70cm Call 446.0", 446.0, 25), ch("70cm 446.500", 446.5, 25), ch("70cm 446.550", 446.55, 25),
			ch("APRS 144.390", 144.39, 12.5),
		],
	},
	// Not receivable by these radios: listed so the editor can say why
	{ id: "cb", zone: "CB", tx: "never", channels: [
		ch("CB 1", 26.965, 12.5), ch("CB 2", 26.975, 12.5), ch("CB 3", 26.985, 12.5), ch("CB 4", 27.005, 12.5), ch("CB 5", 27.015, 12.5), ch("CB 6", 27.025, 12.5), ch("CB 7", 27.035, 12.5), ch("CB 8", 27.055, 12.5), ch("CB 9 Emergency", 27.065, 12.5), ch("CB 10", 27.075, 12.5), ch("CB 11", 27.085, 12.5), ch("CB 12", 27.105, 12.5), ch("CB 13", 27.115, 12.5), ch("CB 14", 27.125, 12.5), ch("CB 15", 27.135, 12.5), ch("CB 16", 27.155, 12.5), ch("CB 17", 27.165, 12.5), ch("CB 18", 27.175, 12.5), ch("CB 19 Highway", 27.185, 12.5), ch("CB 20", 27.205, 12.5), ch("CB 21", 27.215, 12.5), ch("CB 22", 27.225, 12.5), ch("CB 23", 27.255, 12.5), ch("CB 24", 27.235, 12.5), ch("CB 25", 27.245, 12.5), ch("CB 26", 27.265, 12.5), ch("CB 27", 27.275, 12.5), ch("CB 28", 27.285, 12.5), ch("CB 29", 27.295, 12.5), ch("CB 30", 27.305, 12.5), ch("CB 31", 27.315, 12.5), ch("CB 32", 27.325, 12.5), ch("CB 33", 27.335, 12.5), ch("CB 34", 27.345, 12.5), ch("CB 35", 27.355, 12.5), ch("CB 36", 27.365, 12.5), ch("CB 37", 27.375, 12.5), ch("CB 38", 27.385, 12.5), ch("CB 39", 27.395, 12.5), ch("CB 40", 27.405, 12.5),
	] },
];

// Whether radio r receives a group at all: "ok", or the reason it doesn't ("air": the air band, DM-32UV only)
export function groupAvailable(g, r) {
	if (g.unavailable) return g.unavailable;
	const radio = RADIOS[r] || RADIOS.dm32;
	return g.channels.some((c) => inBands(Math.round(c.rx * 1e6), radio.rx)) ? "ok" : g.id === "air" ? "air" : g.id === "cb" ? "cb" : "band";
}

// The power byte for a channel at most capMw on radio r at hz: 0 (the radio's own power) with no limit of its own, else
// the highest level within it as 2k + 1. {byte, over}: over when no level is known to be within the limit, so the
// lowest (byte 1) is used, which may exceed it (the radio does the same: core/radio/radio_service.h)
export function powerFor(r, hz, capMw) {
	if (capMw == null || capMw === UNLIMITED) return { byte: 0, over: false };
	const levels = (RADIOS[r] || RADIOS.dm32).levels(hz);
	if (!levels) return capMw >= 25000 ? { byte: 0, over: false } : { byte: 1, over: true };
	let best = -1;
	levels.forEach((mw, k) => {
		if (mw <= capMw) best = k;
	});
	return best < 0 ? { byte: 1, over: true } : { byte: 2 * best + 1, over: false };
}
export const powerByte = (r, hz, capMw) => powerFor(r, hz, capMw).byte;

// The group's channels as editor channels for radio r. serviceTx: the user accepted responsibility for transmitting on
// FRS, GMRS, MURS and marine with a radio not certified for them; without it those are receive only. gmrsCall: the
// licensee's call sign, which GMRS transmit also needs
function channelsOf(g, r, gmrsCall, serviceTx, hamTx) {
	const radio = RADIOS[r] || RADIOS.dm32;
	const licensed = gmrsCallValid(gmrsCall);
	const out = [];
	let atLowest = 0;
	for (const c of g.channels) {
		const rxHz = Math.round(c.rx * 1e5) * 10, txHz = c.tx ? Math.round(c.tx * 1e5) * 10 : rxHz;
		if (!inBands(rxHz, radio.rx)) continue;
		let rxOnly = true, power = 0;
		const may = (g.tx === "ham" && hamTx) || (serviceTx && (g.tx === "capped" || (g.tx === "license" && licensed)));
		if (may) {
			const p = powerFor(r, txHz, c.cap);
			rxOnly = false;
			power = p.byte;
			if (p.over) atLowest++;
		}
		out.push(newChannel({ name: c.name.slice(0, LIMITS.name), rxHz, txHz, mode: "fm", bw: c.bw, rxOnly, power, colorCode: 1 }));
	}
	return { chans: out, atLowest };
}

// Add the groups with these ids as zones after the codeplug's, for radio r ("dm32", "dm1701", "db25d"). serviceTx:
// transmit allowed on FRS, GMRS (with gmrsCall), MURS and marine (the user's acknowledgment; off, they are receive
// only). Returns {channels, zones, skipped: [{id, why}], atLowest, gmrsRx, serviceRx}; a group already added (a zone of
// its name) is skipped, so adding twice doesn't duplicate it
// hamTx: amateur simplex may transmit (the Radio tab's amateur transmit setting: hamtx.js)
export function addGroups(m, ids, { radio = "dm32", gmrsCall = "", serviceTx = false, hamTx = false } = {}) {
	const out = { channels: 0, zones: 0, skipped: [], atLowest: 0, gmrsRx: false, serviceRx: false };
	const names = new Set(m.zones.map((z) => z.name));
	for (const id of ids) {
		const g = GROUPS.find((x) => x.id === id);
		if (!g) continue;
		const avail = groupAvailable(g, radio);
		if (avail !== "ok") {
			out.skipped.push({ id, why: avail });
			continue;
		}
		if (names.has(g.zone)) {
			out.skipped.push({ id, why: "present" });
			continue;
		}
		const { chans, atLowest } = channelsOf(g, radio, gmrsCall, serviceTx, hamTx);
		if (m.channels.length + chans.length > LIMITS.channels) {
			out.skipped.push({ id, why: "full" });
			continue;
		}
		if (m.zones.length >= LIMITS.zones) {
			out.skipped.push({ id, why: "zones_full" });
			continue;
		}
		m.channels.push(...chans);
		assignNumbers(m.channels, LIMITS.channels);
		m.zones.push({ name: g.zone, channels: chans, slot: null });
		names.add(g.zone);
		out.channels += chans.length;
		out.zones++;
		out.atLowest += atLowest;
		if ((g.tx === "capped" || g.tx === "license") && !serviceTx) out.serviceRx = true;
		else if (g.tx === "license" && !gmrsCallValid(gmrsCall)) out.gmrsRx = true;
	}
	return out;
}

// The service power limit at hz for a channel bw kHz wide, in mW, or 0 where none applies: the firmware's own table
// (core/radio/radio_service.h), FRS 12.5 kHz and GMRS 25 kHz where they share channels
export function serviceCapMw(hz, bw) {
	const narrow = bw !== 25;
	const on = (lo, hi) => hz >= lo && hz <= hi && (hz - lo) % 25000 === 0;
	if (on(462562500, 462712500)) return narrow ? 2000 : 5000;
	if (on(467562500, 467712500)) return 500;
	if (on(462550000, 462725000)) return narrow ? 2000 : 0;	// GMRS main channels: 50 W, above these radios
	if ([151820000, 151880000, 151940000, 154570000, 154600000].includes(hz)) return 2000;
	if (hz === 156650000 || hz === 156375000) return 1000;
	if (hz >= 156025000 && hz <= 157425000) return 25000;
	return 0;
}

// The highest power byte channel c may have on radio r: its service limit's level (lowest when no level is known to be
// within it), or 0 for no limit (JARFF: the Channels tab offers no more)
export function maxPowerByte(r, c) {
	const hz = c.txHz || c.rxHz;
	const cap = hz ? serviceCapMw(hz, c.bw) : 0;
	if (!cap) return 0;
	const levels = (RADIOS[r] || RADIOS.dm32).levels(hz);
	if (levels && levels.every((mw) => mw <= cap)) return 0;	// every level within it
	return powerFor(r, hz, cap).byte;
}
