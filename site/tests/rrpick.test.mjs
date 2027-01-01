import { test } from "node:test";
import assert from "node:assert/strict";
import { stringify } from "../static/js/codeplug/csv.js";

test("an agency download's rows read as choices, with the columns the picker shows", async () => {
	const { freqRowsOf } = await import("../static/js/editor/rrpart.js");
	const csv = stringify([["Frequency Output", "Frequency Input", "FCC Callsign", "Agency/Category", "Description", "Alpha Tag", "PL Tone", "Mode"],
		["155.4750", "", "", "County Sheriff", "Dispatch", "SO Disp", "156.7 PL", "FMN"], ["154.3850", "", "", "County Fire", "Fire dispatch", "Fire Disp", "", "FMN"]]);
	const { items } = freqRowsOf(csv);
	assert.equal(items.length, 2);
	assert.equal(items[0].alpha, "SO Disp");
	assert.equal(items[1].cat, "County Fire");
});
