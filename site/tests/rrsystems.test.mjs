// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// RadioReference trunked systems into Systems (rrsystems.js), talkgroup picking and duplicates (radioref.js)

import { test } from "node:test";
import assert from "node:assert/strict";

import { siteRows, buildP25System } from "../static/js/codeplug/rrsystems.js";
import { importRadioRef, talkgroupRows, addTalkgroupContacts } from "../static/js/codeplug/radioref.js";
import { empty, encode, decode } from "../static/js/codeplug/model.js";

const SITES = 'RFSS,Site Dec,Site Hex,Site NAC,Description,County Name,Lat,Lon,Range,Frequencies,,,\n' +
	'1,001,001,293,Washington,District of Columbia,31.3,-94.7,20,851.0125c,851.5125a,852.0125,\n' +
	'1,002,002,293,Nacogdoches,Nacogdoches,31.6,-94.6,20,852.5125,853.0125,,\n';
const TGS = 'Decimal,Hex,Alpha Tag,Mode,Description,Tag,Category\n1001,3e9,Disp,D,Dispatch,Law Dispatch,County\n1002,3ea,Secret,DE,Enc,,County\n1003,3eb,Fire,D,Fire,Fire Dispatch,County\n';

test("a site CSV's sites and control channels", () => {
	const s = siteRows(SITES);
	assert.equal(s.length, 2);
	assert.deepEqual(s[0].freqs.map((f) => f.use), ["c", "a", ""]);
	assert.equal(s[0].rfss, 1);
	assert.equal(s[1].site, 2);
	assert.equal(siteRows(TGS), null);
});

test("a P25 system with sites, control channels, contacts and one trunked channel following all its talkgroups, written and read back", () => {
	const m = empty();
	const tgs = talkgroupRows(TGS).filter((t) => !t.enc);
	const r = buildP25System(m, { name: "Capital P25", wacn: "BEE00", sysid: "1B3", sites: siteRows(SITES), talkgroups: tgs });
	assert.equal(r.sites, 2);
	assert.equal(r.controls, 2 + 2);	// site 1: the marked two; site 2: none marked, all of them
	assert.equal(r.contacts, 2);
	assert.equal(r.channels, 1);	// one channel, its RX group list the two talkgroups (JARFF)
	assert.equal(m.rxLists.length, 1);
	assert.equal(m.rxLists[0].contacts.length, 2);
	assert.equal(m.channels[0].rxList, m.rxLists[0]);
	assert.equal(m.channels[0].name, "Capital P25");
	assert.equal(m.systems.length, 1);
	assert.equal(m.systems[0].fields.wacn, 0xBEE00);
	assert.equal(m.systems[0].fields.sysid, 0x1B3);
	assert.ok(m.channels.every((c) => c.kind === 3 && c.system === m.systems[0] && c.contact && !c.tagTx));
	assert.equal(m.channels[0].rxHz, 851012500);	// the stand-in: the first control channel
	const back = decode(encode(m));
	assert.equal(back.systems.length, 1);
	assert.equal(back.systems[0].entries.filter((e) => e.cls === 0).length, 4);
	assert.equal(back.channels.filter((c) => c.kind === 3).length, 1);
	assert.equal(back.channels[0].rxList.contacts.length, 2);
	// 40 talkgroups: two channels, 32 and 8 (an RX group list's room), and "each" adds one a talkgroup
	const m2 = empty();
	const many = Array.from({ length: 40 }, (_, i) => ({ id: 2000 + i, name: `TG ${2000 + i}` }));
	const r2 = buildP25System(m2, { name: "Big", sites: siteRows(SITES), talkgroups: many, channels: "each" });
	assert.equal(r2.channels, 2 + 40);
	assert.deepEqual(m2.rxLists.map((l) => [l.name, l.contacts.length]), [["Big 1", 32], ["Big 2", 8]]);
});

test("talkgroups: only the picked; the same number from another system kept, the same number and name not", () => {
	const m = empty();
	importRadioRef(m, TGS, "A", { only: new Set([1001]) });
	assert.deepEqual(m.contacts.map((c) => c.id), [1001]);
	const r = addTalkgroupContacts(m, [{ id: 1001, name: "Disp" }, { id: 1001, name: "Other Disp" }]);
	assert.equal(r.added, 1);
	assert.equal(r.skipped, 1);
	assert.deepEqual(m.contacts.map((c) => c.name), ["Disp", "Other Disp"]);
});

test("frequencies: no zones, no duplicates on a second import, a nameless ham row by its call sign", () => {
	const csv = 'Frequency Output,Frequency Input,FCC Callsign,Agency/Category,Description,Alpha Tag,PL Tone,Mode,Class Station Use,Tag\n' +
		'146.94000,146.34000,W5XYZ,Amateur Radio,,,118.8 PL,FM,RM,Ham\n154.20500,,WXY297,Fire,Fire Dispatch,FD Disp,118.8 PL,FMN,,Fire Dispatch\n';
	const m = empty();
	const a = importRadioRef(m, csv, "x", { radio: "dm32" });
	assert.equal(a.counts.zones, 0);
	assert.equal(m.zones.length, 0);
	assert.deepEqual(m.channels.map((c) => c.name), ["W5XYZ", "FD Disp"]);
	assert.throws(() => importRadioRef(m, csv, "x", { radio: "dm32" }));	// nothing new: "empty"
	assert.equal(m.channels.length, 2);
});

import { parseTalkgroupList } from "../static/js/codeplug/networks.js";

test("DMR network lists: BrandMeister JSON, TGIF CSV, Pi-Star TGList (talkgroups only)", () => {
	assert.deepEqual(parseTalkgroupList('{"91":"World-wide","3100":"USA","bad":"x"}'), [{ id: 91, name: "World-wide" }, { id: 3100, name: "USA" }]);
	assert.deepEqual(parseTalkgroupList("TG Number,TG Name\n101,Tac-101\n110,North America\n"), [{ id: 101, name: "Tac-101" }, { id: 110, name: "North America" }]);
	assert.deepEqual(parseTalkgroupList("# comment\n1;0;LOCAL;TG1\n4000;1;UNLINK;REF\n91;0;WORLD-WIDE;TG91\n"), [{ id: 1, name: "LOCAL" }, { id: 91, name: "WORLD-WIDE" }]);
});
