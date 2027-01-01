// SPDX-License-Identifier: MIT
// The startup picture (bootimage.js, JARFF): its block in the custom data area, kept beside the
// area's other blocks, through the codeplug's encode and decode
import { test } from "node:test";
import assert from "node:assert/strict";
import { CodeplugImage, FL, EDITOR_REGIONS } from "../static/js/codeplug/image.js";
import { quantize, encodeBootImage, decodeBootImage, readArea, packBootImage, SCREENS, TYPE, FLAG_TEXT } from "../static/js/codeplug/bootimage.js";
import { decodeGeneral, encodeGeneral } from "../static/js/codeplug/records.js";

function picture(w, h) {
	const rgba = new Uint8ClampedArray(w * h * 4);
	for (let i = 0; i < w * h; i++) {
		const x = i % w, y = (i / w) | 0;
		rgba.set([(x * 255) / w, (y * 255) / h, 90, 255], i * 4);
	}
	return quantize(rgba, w, h);
}

test("a picture: at most 14 colors, its block read back the same", () => {
	const { w, h } = SCREENS.dm32;
	const img = picture(w, h);
	assert.ok(img.colors >= 2 && img.colors <= 14);
	assert.equal(img.flags, FLAG_TEXT);
	const b = CodeplugImage.blank().bytes;
	encodeBootImage(b, img);
	const back = decodeBootImage(b);
	assert.equal(back.w, w);
	assert.equal(back.h, h);
	assert.deepEqual([...back.pixels], [...img.pixels]);
	assert.deepEqual(back.palette, img.palette);
});

test("the area's other blocks stay; removing the picture keeps them", () => {
	const b = CodeplugImage.blank().bytes;
	b.set([0x4F, 0x70, 0x65, 0x6E, 0x47, 0x44, 0x37, 0x37, 3, 0, 0, 0], FL);
	b.set([2, 0, 0, 0, 4, 0, 0, 0, 9, 8, 7, 6], FL + 12);	// a boot melody block
	encodeBootImage(b, picture(SCREENS.db25d.w, SCREENS.db25d.h));
	let a = readArea(b);
	assert.equal(a.version, 3);
	assert.deepEqual(a.blocks.map((x) => x.type), [2, TYPE]);
	assert.deepEqual([...a.blocks[0].data], [9, 8, 7, 6]);
	encodeBootImage(b, null);
	a = readArea(b);
	assert.deepEqual(a.blocks.map((x) => x.type), [2]);
	assert.equal(decodeBootImage(b), null);
	assert.ok(b.subarray(FL + 24, FL + 0x9000).every((x) => x === 0xFF));	// the picture's bytes erased
});

test("a changed byte: no picture (the firmware's CRC check)", () => {
	const b = CodeplugImage.blank().bytes;
	encodeBootImage(b, picture(SCREENS.dm1701.w, SCREENS.dm1701.h));
	b[FL + 12 + 8 + 100] ^= 1;
	assert.equal(decodeBootImage(b), null);
});

test("through the codeplug's general settings, and the editor reads and writes its area", () => {
	const b = CodeplugImage.blank().bytes;
	const g = decodeGeneral(b);
	assert.equal(g.bootImage, null);
	const img = picture(SCREENS.dm32.w, SCREENS.dm32.h);
	encodeGeneral({ ...g, bootImage: img }, b);
	assert.equal(decodeGeneral(b).bootImage.w, SCREENS.dm32.w);
	const end = FL + 12 + 8 + packBootImage(img).length;
	assert.ok(EDITOR_REGIONS.some(([x, y]) => x <= FL + 0x2000 && y >= end));
});
