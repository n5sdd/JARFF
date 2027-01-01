import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeChan, encodeChan, decodeRadio, encodeRadio, dstarKind } from "../static/js/codeplug/mode_dstar.js";
import { KINDS } from "../static/js/codeplug/modes.js";

test("a D-STAR channel's UR, RPT1, RPT2 and flag round trip; an empty block reads CQCQCQ simplex", () => {
	const p = { ur: "cqcqcq", rpt1: "W1XYZ  B", rpt2: "W1XYZ  G", mineOnly: true };
	const b = encodeChan(p);
	assert.equal(b.length, 25);
	assert.deepEqual(decodeChan(b), { ur: "CQCQCQ", rpt1: "W1XYZ  B", rpt2: "W1XYZ  G", mineOnly: true });
	assert.deepEqual(decodeChan(new Uint8Array(0)), { ur: "CQCQCQ", rpt1: "", rpt2: "", mineOnly: false });
});
test("the radio-wide record: MY, suffix and text; none of them: no record", () => {
	const b = encodeRadio({ my: "n0call", suffix: "id51", text: "Hello from 20500" });
	assert.equal(b.length, 32);
	assert.deepEqual(decodeRadio(b), { my: "N0CALL", suffix: "ID51", text: "Hello from 20500" });
	assert.equal(encodeRadio({ my: "", text: "" }), null);
});
test("the registry holds D-STAR as kind 104, short name DSTR", () => {
	const k = KINDS.find((x) => x.id === 104);
	assert.equal(k.short, "DSTR");
	assert.equal(k.module, dstarKind);
	const errs = [], warns = [];
	dstarKind.validate({}, { ur: "CQCQCQ", rpt1: "W1XYZ  B", rpt2: "" }, { err: (f, c) => errs.push(c), warn: (f, c) => warns.push(c) });
	assert.deepEqual(errs, []);
	assert.deepEqual(warns, ["dstar_rpt_pair"]);
});
test("RPT1 and RPT2 padded to the module's place; a hotspot channel without them warned", async () => {
	const { padRpt } = await import("../static/js/codeplug/mode_dstar.js");
	assert.equal(padRpt("n0call b"), "N0CALL B");
	assert.equal(padRpt("w1xyz b"), "W1XYZ  B");
	assert.equal(padRpt("W1XYZ G"), "W1XYZ  G");
	assert.equal(padRpt("W1XYZ  B"), "W1XYZ  B");
	const warns = [];
	dstarKind.validate({}, { ur: "CQCQCQ", rpt1: "", rpt2: "" }, { err: () => {}, warn: (f, c) => warns.push(c) });
	assert.deepEqual(warns, ["dstar_no_rpt"]);
	const w2 = [];
	dstarKind.validate({}, { ur: "CQCQCQ", rpt1: "N0CALL B", rpt2: "N0CALL G" }, { err: () => {}, warn: (f, c) => w2.push(c) });
	assert.deepEqual(w2, []);
	assert.equal(decodeChan(encodeChan({ ur: "", rpt1: "n0call b", rpt2: "n0call g" })).rpt1, "N0CALL B");
});

test("the editor's own check runs D-STAR channels and settings without throwing", async () => {
	const { validateModes } = await import("../static/js/codeplug/channelmodes.js");
	const { empty } = await import("../static/js/codeplug/model.js");
	const m = empty();
	m.channels.push({ name: "Hotspot", kind: 104, params: { ur: "CQCQCQ", rpt1: "", rpt2: "" }, rx_hz: 438800000, tx_hz: 438800000 });
	m.modeSettings = { ...(m.modeSettings || {}), 104: { my: "N0CALL B", suffix: "TOOLONG", text: "" } };
	const errs = [], warns = [];
	validateModes(m, (...a) => errs.push(a[3]), (...a) => warns.push(a[3]));
	assert.ok(warns.includes("dstar_no_rpt"), JSON.stringify(warns));
});

test("a channel saved before RPT padding counts as stale and is written padded (v0.5.2)", () => {
	const old = new Uint8Array(25);
	const put = (at, s) => { for (let i = 0; i < s.length; i++) old[at + i] = s.charCodeAt(i); };
	put(0, "CQCQCQ"); put(8, "W1XYZ B"); put(16, "W1XYZ  G");
	assert.equal(dstarKind.stale(old), true);
	const fields = dstarKind.decode(old);
	const enc = dstarKind.encode(fields, old);
	assert.equal(String.fromCharCode(...enc.subarray(8, 16)), "W1XYZ  B");
	assert.equal(dstarKind.stale(enc), false);
});
