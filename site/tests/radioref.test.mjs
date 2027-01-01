// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Copyright (c) 2026 Stephen Davidson
// RadioReference CSV import (static/js/codeplug/radioref.js) and the channel groups (library.js): which layout a file
// is, how rows map to channels and contacts, what is left out, and that both add to what is there. The samples are
// made up in RadioReference's column layout.

import { test } from "node:test";
import assert from "node:assert/strict";

import { empty, newChannel, encode, decode } from "../static/js/codeplug/model.js";
import { radioRefKind, importRadioRef, parseRrTone, RadioRefError, hamBand } from "../static/js/codeplug/radioref.js";
import { GROUPS, RADIOS, addGroups, groupAvailable, gmrsCallValid, powerByte } from "../static/js/codeplug/library.js";

const FREQ = `"Frequency Output","Frequency Input","FCC Callsign","Agency/Category","Description","Alpha Tag","PL Tone","Mode","Class Station Use","Tag"
"154.20500","","WXY297","Fire","Fire Dispatch","FD Disp","118.8 PL","FMN","BM","Fire Dispatch"
"155.47500","","","Fire","Mutual Aid","FD Mutual Aid Long","CSQ","FM","BM","Fire-Tac"
"453.85000","458.85000","","Police","PD Main","PD Main","NAC 293","P25","RM","Law Dispatch"
"454.10000","459.10000","","Police","PD Data","PD Data","CC3","DMR","RM","Law Talk"
"146.94000","146.34000","W5ABC","Amateur Radio","Club repeater","W5ABC Rpt","D023 N","FM","RM","Ham"
"856.06250","811.06250","","Trunk","Control","Ctl","","P25","RM","Law"
"121.50000","","","Air","Guard","Guard","","AM","","Aircraft"
"460.00000","","","Business","Trunk","Biz","","NXDN48","","Business"
`;

const TG = `Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category
1001,3e9,County Disp,D,County Dispatch,Law Dispatch,Sheriff
1002,3ea,County Tac,DE,Tactical,Law Tac,Sheriff
1003,3eb,Fire Ops,T,Fire Operations,Fire-Tac,Fire
`;

test("the layout is told from the header", () => {
	assert.equal(radioRefKind(FREQ), "frequencies");
	assert.equal(radioRefKind(TG), "talkgroups");
	assert.equal(radioRefKind("Location,Name,Frequency,Duplex,Offset,Tone,Mode\n"), null);
});

test("tone cells", () => {
	assert.deepEqual(parseRrTone("118.8 PL"), { tone: "118.8" });
	assert.deepEqual(parseRrTone("CSQ"), { tone: "" });
	assert.deepEqual(parseRrTone("D023 N"), { tone: "D023N" });
	assert.deepEqual(parseRrTone("023 DPL"), { tone: "D023N" });
	assert.deepEqual(parseRrTone("NAC 293"), { nac: 0x293 });
	assert.deepEqual(parseRrTone("F7E NAC"), { nac: 0xF7E });
	assert.deepEqual(parseRrTone("CC3"), { cc: 3 });
});

test("frequency rows become receive-only channels after what is there; zones only when asked", () => {
	const m = empty();
	m.channels.push(newChannel({ number: 1, name: "Mine" }));
	m.zones.push({ name: "Mine", channels: [m.channels[0]], slot: null });
	const r = importRadioRef(m, FREQ, "county.csv", { zones: true });
	assert.equal(r.kind, "frequencies");
	assert.equal(r.counts.channels, 5);
	assert.equal(m.channels.length, 6);
	assert.equal(m.channels[0].name, "Mine");
	assert.deepEqual(m.zones.map((z) => z.name), ["Mine", "Fire", "Police", "Amateur Radio"]);
	const plain = empty();
	importRadioRef(plain, FREQ, "county.csv");
	assert.equal(plain.zones.length, 0);
	const by = (n) => m.channels.find((c) => c.name === n);
	assert.equal(by("FD Disp").bw, 12.5);
	assert.equal(by("FD Disp").rxTone, "118.8");
	assert.equal(by("FD Disp").rxOnly, true);
	assert.equal(by("FD Mutual Aid Lo").name.length, 16);
	assert.equal(by("PD Main").kind, 2);
	assert.equal(by("PD Main").params.rxNac, 0x293);
	assert.equal(by("PD Data").mode, "dmr");
	assert.equal(by("PD Data").colorCode, 3);
	assert.equal(by("W5ABC Rpt").txHz, 146340000);
	assert.equal(by("W5ABC Rpt").rxOnly, true);
	const notes = Object.fromEntries(r.notes.map((x) => [x.code, x.n]));
	assert.equal(notes.outside_band, 2);	// 856 MHz and the air band
	assert.equal(notes.mode, 1);		// NXDN
	assert.equal(notes.shortened, 1);
	// the codeplug still writes and reads back
	assert.equal(decode(encode(m)).channels.length, 6);
});

test("amateur rows may transmit when allowed", () => {
	const m = empty();
	importRadioRef(m, FREQ, "county.csv", { allowHamTx: true });
	assert.equal(m.channels.find((c) => c.name === "W5ABC Rpt").rxOnly, false);
	assert.equal(m.channels.find((c) => c.name === "FD Disp").rxOnly, true);
});

test("talkgroups become group contacts, encrypted and repeated ones left out", () => {
	const m = empty();
	const r = importRadioRef(m, TG, "system.csv");
	assert.equal(r.counts.contacts, 2);
	assert.deepEqual(m.contacts.map((c) => [c.name, c.id, c.type]), [["County Disp", 1001, "group"], ["Fire Ops", 1003, "group"]]);
	const again = importRadioRef(m, TG.replace("1001,3e9,County Disp", "1004,3ec,New TG"), "system.csv");
	assert.equal(again.counts.contacts, 1);
	assert.equal(again.notes.find((x) => x.code === "duplicate").n, 1);
});

test("a file of another layout, and one with nothing usable", () => {
	assert.throws(() => importRadioRef(empty(), "a,b,c\n1,2,3\n"), (e) => e instanceof RadioRefError && e.code === "not_radioref");
	const only = FREQ.split("\n").slice(0, 1).concat(['"121.50000","","","Air","Guard","Guard","","AM","",""']).join("\n");
	assert.throws(() => importRadioRef(empty(), only), (e) => e instanceof RadioRefError && e.code === "empty");
});

test("channel groups are added once each; FRS transmits within its limit, NOAA never", () => {
	const m = empty();
	const out = addGroups(m, ["frs", "noaa", "ham", "cb"], { radio: "dm32", serviceTx: true, hamTx: true });
	// CB: the DM-32UV receives it in AM, receive only (JARFF); the DM-1701 doesn't
	assert.equal(out.zones, 4);
	assert.equal(out.channels, 22 + 7 + 10 + 40);
	assert.deepEqual(out.skipped, []);
	assert.ok(m.zones.find((z) => z.name === "CB").channels.every((c) => c.rxOnly));
	assert.deepEqual(addGroups(empty(), ["cb"], { radio: "dm1701" }).skipped, [{ id: "cb", why: "cb" }]);
	const frs = m.zones.find((z) => z.name === "FRS").channels;
	assert.ok(frs.every((c) => !c.rxOnly && c.bw === 12.5));
	// DM-32 UHF levels 500, 1000, 2500, 5000, 8000 mW: FRS 1 (2 W) at 1 W (level 1, byte 3); FRS 8 (0.5 W) level 0
	assert.equal(frs[0].power, 3);
	assert.equal(frs[7].power, 1);
	assert.ok(m.zones.find((z) => z.name === "NOAA Weather").channels.every((c) => c.rxOnly));
	assert.ok(m.zones.find((z) => z.name === "Ham Simplex").channels.every((c) => !c.rxOnly && c.power === 0));
	assert.equal(m.zones.find((z) => z.name === "NOAA Weather").channels[0].rxHz, 162550000);
	const again = addGroups(m, ["frs"]);
	assert.equal(again.zones, 0);
	assert.deepEqual(again.skipped, [{ id: "frs", why: "present" }]);
	assert.equal(decode(encode(m)).channels.length, 79);	// CB stored and read back too
});

test("GMRS transmits only with a valid call sign", () => {
	assert.ok(gmrsCallValid("WZZZ999") && gmrsCallValid("wxyz123") && gmrsCallValid("KAE1234"));
	assert.ok(!gmrsCallValid("") && !gmrsCallValid("N0CALL") && !gmrsCallValid("WSLC22"));
	const rx = empty();
	const a = addGroups(rx, ["gmrs"], { radio: "dm32", gmrsCall: "N0CALL", serviceTx: true });
	assert.ok(a.gmrsRx);
	assert.ok(rx.channels.every((c) => c.rxOnly));
	const tx = empty();
	const b = addGroups(tx, ["gmrs"], { radio: "dm32", gmrsCall: "WZZZ999", serviceTx: true });
	assert.ok(!b.gmrsRx);
	const by = (n) => tx.channels.find((c) => c.name === n);
	assert.ok(!by("GMRS 1").rxOnly && by("GMRS 1").bw === 25 && by("GMRS 1").power === 7);	// 5 W
	assert.equal(by("GMRS 8").power, 1);	// 0.5 W
	assert.equal(by("GMRS 15").power, 0);	// 50 W: the radio's own power
	assert.equal(by("GMRS 15R").txHz, 467550000);
});

test("MURS and marine power on each radio; the DB25-D, without measured watts, at its lowest", () => {
	const d = empty();
	addGroups(d, ["murs", "marine"], { radio: "dm1701", serviceTx: true });
	const by = (m, n) => m.channels.find((c) => c.name === n);
	assert.equal(by(d, "MURS 1").power, 5);	// DM-1701 levels 250, 500, 1000, 2500, 5000: 1 W is level 2
	assert.equal(by(d, "MAR 16 Distress").power, 9);	// 25 W: the top level
	assert.equal(by(d, "MAR 13 Bridge").power, 5);	// 1 W
	const b = empty();
	const out = addGroups(b, ["murs", "marine"], { radio: "db25d", serviceTx: true });
	assert.ok(!by(b, "MURS 1").rxOnly && by(b, "MURS 1").power === 1);
	assert.ok(!by(b, "MAR 13 Bridge").rxOnly && by(b, "MAR 13 Bridge").power === 1);
	assert.ok(!by(b, "MAR 16 Distress").rxOnly && by(b, "MAR 16 Distress").power === 0);
	assert.equal(out.atLowest, 5 + 2);
	assert.equal(powerByte("dm32", 151820000, 2000), 3);
});

test("without the acknowledgment FRS, GMRS, MURS and marine are receive only; amateur simplex still transmits", () => {
	const m = empty();
	const out = addGroups(m, ["frs", "gmrs", "murs", "marine", "ham"], { radio: "dm32", gmrsCall: "WZZZ999", hamTx: true });
	assert.ok(out.serviceRx && !out.gmrsRx);
	for (const z of ["FRS", "GMRS", "MURS", "Marine VHF"]) assert.ok(m.zones.find((x) => x.name === z).channels.every((c) => c.rxOnly), z);
	assert.ok(m.zones.find((x) => x.name === "Ham Simplex").channels.every((c) => !c.rxOnly));
});

test("the air band only on the DM-32UV, receive only", () => {
	const g = GROUPS.find((x) => x.id === "air");
	assert.equal(groupAvailable(g, "dm32"), "ok");
	assert.equal(groupAvailable(g, "dm1701"), "air");
	const m = empty();
	addGroups(m, ["air"], { radio: "dm32" });
	assert.ok(m.channels.length === 8 && m.channels.every((c) => c.rxOnly));
	const n = empty();
	assert.deepEqual(addGroups(n, ["air"], { radio: "db25d" }).skipped, [{ id: "air", why: "air" }]);
});

test("every group's channels are in the DM-32UV's bands, names fit", () => {
	for (const g of GROUPS) {
		for (const c of g.channels) {
			assert.ok(RADIOS.dm32.rx.some(([lo, hi]) => c.rx * 1e6 >= lo && c.rx * 1e6 < hi), `${g.id} ${c.name}`);
			assert.ok(c.name.length <= 16, c.name);
		}
	}
	const gmrs = GROUPS.find((g) => g.id === "gmrs").channels.find((c) => c.name === "GMRS 15R");
	assert.equal(gmrs.tx, 467.55);
});

test("amateur rows transmit only inside the amateur bands; air band AM rows on the DM-32UV", () => {
	assert.ok(hamBand(146520000) && hamBand(441100000) && !hamBand(453100000) && !hamBand(151820000));
	const csv = 'Frequency Output,Frequency Input,FCC Callsign,Agency/Category,Description,Alpha Tag,PL Tone,Mode,Class Station Use,Tag\n' +
		'441.10000,446.10000,,Amateur,P25 repeater,HAM P25,,P25,RM,Ham\n' +
		'453.10000,458.10000,,Amateur,Wrong band,BAD HAM,,P25,RM,Ham\n' +
		'121.50000,,,Aviation,Guard,AIR GUARD,,AM,FB,Aircraft\n';
	const a = empty();
	importRadioRef(a, csv, "rr.csv", { allowHamTx: true, radio: "dm32" });
	const by = (n) => a.channels.find((c) => c.name === n);
	assert.ok(by("HAM P25").tagTx);	// P25: transmit is the tag's
	assert.ok(!by("BAD HAM").tagTx);
	assert.ok(by("AIR GUARD") && by("AIR GUARD").rxOnly);
	const b = empty();
	importRadioRef(b, csv, "rr.csv", { allowHamTx: true, radio: "dm1701" });
	assert.ok(!b.channels.some((c) => c.name === "AIR GUARD"));
});

test("channels added with a name in use get a number, within 16 bytes (JARFF)", async () => {
	const { uniqueChannelNames, newChannel } = await import("../static/js/codeplug/model.js");
	const m = empty();
	for (const n of ["Sheriff Dispatch", "FIRE", "FIRE"]) m.channels.push(newChannel({ name: n, rxHz: 155e6, txHz: 155e6 }));
	const added = new Set([newChannel({ name: "Sheriff Dispatch", rxHz: 156e6, txHz: 156e6 }), newChannel({ name: "FIRE", rxHz: 157e6, txHz: 157e6 })]);
	m.channels.push(...added);
	assert.equal(uniqueChannelNames(m, added), 2);
	assert.deepEqual(m.channels.map((c) => c.name), ["Sheriff Dispatch", "FIRE", "FIRE", "Sheriff Dispa(2)", "FIRE(2)"]);
	assert.equal(uniqueChannelNames(m, null), 1);
	assert.equal(m.channels[2].name, "FIRE(3)");
});
