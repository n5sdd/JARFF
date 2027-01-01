// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// The radio's Settings rows as codeplug keys (kv.js, menu_catalog.js) and zone-order renumbering (model.js)

import { test } from "node:test";
import assert from "node:assert/strict";

import { KEYS, MENU_KEY_BASE, putKeys, decodeArea, getKey, KV_ADDR, KV_SIZE } from "../static/js/codeplug/kv.js";
import { MENU_CATALOG } from "../static/js/codeplug/menu_catalog.js";
import { empty, newChannel, renumberByZones } from "../static/js/codeplug/model.js";

test("every catalog row is a key at 0x1E00 + its id, the programmable keys included", () => {
	assert.ok(MENU_CATALOG.length > 60);
	for (const r of MENU_CATALOG) {
		const row = KEYS.find((k) => k.name === `menu${r.id}`);
		assert.ok(row && row.key === MENU_KEY_BASE + r.id, `menu${r.id}`);
	}
	// Settings > Keys: a press and a long press row per role, UI_SET_KEY_FIRST (42) up
	assert.equal(MENU_CATALOG.filter((r) => !r.label).length, 18);
	assert.ok(MENU_CATALOG.find((r) => r.id === 7 && r.label.en === "Theme"));
});

test("a menu key written and read back; absent leaves the radio's own", () => {
	const b = new Uint8Array(KV_ADDR + KV_SIZE).fill(0xFF);
	const theme = KEYS.find((k) => k.name === "menu7"), keyTones = KEYS.find((k) => k.name === "menu0");
	assert.ok(putKeys(b, { menu7: 4, menu0: false }));
	const e = decodeArea(b).entries;
	assert.equal(getKey(e, theme), 4);
	assert.equal(getKey(e, keyTones), false);
	assert.equal(getKey(e, KEYS.find((k) => k.name === "menu5")), null);
	assert.ok(putKeys(b, { menu7: null }));
	assert.equal(getKey(decodeArea(b).entries, theme), null);
});

test("renumbering in zone order", () => {
	const m = empty();
	const ch = (n, name) => Object.assign(newChannel({ name, rxHz: 146520000, txHz: 146520000 }), { number: n });
	const a = ch(1, "A"), b = ch(2, "B"), c = ch(3, "C"), d = ch(4, "D");
	m.channels.push(a, b, c, d);
	m.zones.push({ name: "Z1", channels: [c, a], slot: null }, { name: "Z2", channels: [a, d], slot: null });
	renumberByZones(m);
	assert.deepEqual(m.channels.map((x) => x.name), ["C", "A", "D", "B"]);
	assert.deepEqual([c, a, d, b].map((x) => x.number), [1, 2, 3, 4]);
});
