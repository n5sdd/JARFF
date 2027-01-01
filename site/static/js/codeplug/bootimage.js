// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// The startup picture (core/codeplug/boot_image.h): a block of our own type in the custom data area at flash image
// 0x00000 (docs/spec/open-firmware-cps.md 7.4: "OpenGD77", a version, then blocks of type and length). Other blocks
// there (qdmr's boot melody, satellites) are kept as they are. Also the picture's making: any image fitted or cropped
// to a radio's screen and brought down to its 16-color palette (14 colors, the boot screen's text keeps two), with
// error diffusion so photos keep their shading.
import { FL } from "./image.js";
import { crc32 } from "../flasher/bytes.js";

export const AREA = [FL + 0x00000, FL + 0x10000];
export const TYPE = 0x4E354231;		// "1B5N" little endian (BOOT_IMAGE_TYPE)
const MAGIC = 0x4942354E;		// "N5BI"
const HDR = 48;
export const MAX_SIDE = 480;
export const FLAG_TEXT = 0x01;
export const FLAG_NO_FOOT = 0x02;	// with FLAG_TEXT: no radio and version line (v0.4.4)
export const COLORS = 14;
const AREA_MAGIC = [0x4F, 0x70, 0x65, 0x6E, 0x47, 0x44, 0x37, 0x37];	// "OpenGD77"

// The screens a picture is made for: the drawable area the boot screen has (the DM-32UV's safe area, the DM-1701's
// rows below the hidden ones)
export const SCREENS = {
	dm32: { w: 220, h: 310 },
	dm1701: { w: 150, h: 120 },
	db25d: { w: 160, h: 128 },
	// Simulation tested only
	d578uv: { w: 160, h: 128 },
	dm36: { w: 220, h: 310 },
	gd88: { w: 320, h: 240 },
	md380: { w: 160, h: 128 },
	mduv380: { w: 160, h: 128 },
};

const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const le16 = (b, o) => b[o] | (b[o + 1] << 8);
const put32 = (b, o, v) => { b[o] = v & 0xFF; b[o + 1] = (v >>> 8) & 0xFF; b[o + 2] = (v >>> 16) & 0xFF; b[o + 3] = (v >>> 24) & 0xFF; };
const put16 = (b, o, v) => { b[o] = v & 0xFF; b[o + 1] = (v >>> 8) & 0xFF; };

// The area's blocks: {version, blocks: [{type, data}], end} (end: where the walk stopped), null without the magic
export function readArea(bytes) {
	const [a, z] = AREA;
	if (bytes.length < a + 12 || AREA_MAGIC.some((v, i) => bytes[a + i] !== v)) return null;
	const out = { version: le32(bytes, a + 8), blocks: [], end: 12 };
	let off = 12;
	for (let n = 0; n < 64 && a + off + 8 <= z; n++) {
		const type = le32(bytes, a + off), len = le32(bytes, a + off + 4);
		if (type === 0xFFFFFFFF || len === 0xFFFFFFFF || len === 0 || len > z - a - off - 8) break;
		out.blocks.push({ type, data: bytes.slice(a + off + 8, a + off + 8 + len) });
		off += 8 + len;
		out.end = off;
	}
	return out;
}

// The stored picture: {w, h, colors, flags, palette: [16 RGB565], pixels: Uint8Array of w * h indexes}, or null when
// there is none or it doesn't check
export function decodeBootImage(bytes) {
	const area = readArea(bytes);
	const blk = area?.blocks.find((x) => x.type === TYPE);
	const d = blk?.data;
	if (!d || d.length < HDR || le32(d, 0) !== MAGIC || d[8] !== 4 || d[9] < 1 || d[9] > 16) return null;
	const w = le16(d, 4), h = le16(d, 6), stride = (w + 1) >> 1;
	if (!w || !h || w > MAX_SIDE || h > MAX_SIDE || d.length < HDR + h * stride) return null;
	if (crc32(d.subarray(16, HDR + h * stride)) !== le32(d, 12)) return null;
	const palette = Array.from({ length: 16 }, (_, i) => le16(d, 16 + 2 * i));
	const pixels = new Uint8Array(w * h);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const v = d[HDR + y * stride + (x >> 1)];
			pixels[y * w + x] = x & 1 ? v & 0x0F : v >> 4;
		}
	}
	return { w, h, colors: d[9], flags: d[10], palette, pixels };
}

// The block's data for a picture
export function packBootImage(img) {
	const { w, h } = img, stride = (w + 1) >> 1;
	const d = new Uint8Array(HDR + h * stride);
	put32(d, 0, MAGIC);
	put16(d, 4, w);
	put16(d, 6, h);
	d[8] = 4;
	d[9] = img.colors;
	d[10] = img.flags & 0xFF;
	for (let i = 0; i < 16; i++) put16(d, 16 + 2 * i, img.palette[i] ?? 0);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const v = img.pixels[y * w + x] & 0x0F, o = HDR + y * stride + (x >> 1);
			d[o] = x & 1 ? (d[o] & 0xF0) | v : (d[o] & 0x0F) | (v << 4);
		}
	}
	put32(d, 12, crc32(d.subarray(16)));
	return d;
}

// Write (img) or remove (null) the picture in the image's custom data area, keeping the other blocks. The area is
// laid out again from its start; what follows the last block is erased up to where the old blocks ended
export function writeBlock(bytes, type, data) {
	const [a, z] = AREA;
	const area = readArea(bytes);
	if (!area && !data) return;
	const blocks = (area?.blocks ?? []).filter((x) => x.type !== type);
	if (data) blocks.push({ type, data });
	const size = 12 + blocks.reduce((n, x) => n + 8 + x.data.length, 0);
	if (a + size > z) throw new Error("too big for the custom data area");
	const old = area ? area.end : 0;
	bytes.fill(0xFF, a, a + Math.min(z - a, Math.max(old, size) + 8));	// the old blocks and the header after them
	bytes.set(AREA_MAGIC, a);
	put32(bytes, a + 8, area ? area.version : 1);
	let off = 12;
	for (const x of blocks) {
		put32(bytes, a + off, x.type);
		put32(bytes, a + off + 4, x.data.length);
		bytes.set(x.data, a + off + 8);
		off += 8 + x.data.length;
	}
	// the walk ends at the next header, erased (0xFF)
}

export const encodeBootImage = (bytes, img) => writeBlock(bytes, TYPE, img ? packBootImage(img) : null);

export const sameImage = (x, y) => x === y || (!!x && !!y && x.w === y.w && x.h === y.h && x.flags === y.flags &&
	x.colors === y.colors && x.palette.every((v, i) => v === y.palette[i]) && x.pixels.every((v, i) => v === y.pixels[i]));

// --- Making a picture ---

const to565 = (r, g, b) => ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3);
export const from565 = (c) => [((c >> 11) & 31) * 255 / 31 | 0, ((c >> 5) & 63) * 255 / 63 | 0, (c & 31) * 255 / 31 | 0];

// Median cut on the pixels' colors: up to n colors, as RGB triples
function medianCut(rgba, n) {
	const px = [];
	const step = Math.max(1, Math.floor(rgba.length / 4 / 20000));	// a sample is enough for the palette
	for (let i = 0; i < rgba.length; i += 4 * step) px.push([rgba[i], rgba[i + 1], rgba[i + 2]]);
	let boxes = [px];
	while (boxes.length < n) {
		let bi = -1, bestRange = -1, bestCh = 0;
		boxes.forEach((b, i) => {
			if (b.length < 2) return;
			for (let c = 0; c < 3; c++) {
				let lo = 255, hi = 0;
				for (const p of b) { if (p[c] < lo) lo = p[c]; if (p[c] > hi) hi = p[c]; }
				if (hi - lo > bestRange) { bestRange = hi - lo; bi = i; bestCh = c; }
			}
		});
		if (bi < 0 || bestRange <= 0) break;
		const b = boxes[bi].sort((x, y) => x[bestCh] - y[bestCh]);
		const mid = b.length >> 1;
		boxes.splice(bi, 1, b.slice(0, mid), b.slice(mid));
	}
	return boxes.filter((b) => b.length).map((b) => {
		const s = [0, 0, 0];
		for (const p of b) { s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; }
		return s.map((v) => Math.round(v / b.length));
	});
}

// The palette: the picture's own colors when it has few enough (a logo, a drawing: each color exact), else median cut
// refined by a few rounds of k-means on a sample of the pixels (a photo)
function choosePalette(rgba, n) {
	const seen = new Map();
	for (let i = 0; i < rgba.length && seen.size <= n; i += 4) {
		const c = to565(rgba[i], rgba[i + 1], rgba[i + 2]);
		seen.set(c, (seen.get(c) || 0) + 1);
	}
	if (seen.size <= n) return [...seen.keys()];
	let centers = medianCut(rgba, n);
	const step = Math.max(1, Math.floor(rgba.length / 4 / 30000));
	for (let round = 0; round < 6; round++) {
		const sum = centers.map(() => [0, 0, 0, 0]);
		for (let i = 0; i < rgba.length; i += 4 * step) {
			const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
			let best = 0, bd = Infinity;
			for (let k = 0; k < centers.length; k++) {
				const c = centers[k], d = 2 * (r - c[0]) ** 2 + 4 * (g - c[1]) ** 2 + 3 * (b - c[2]) ** 2;
				if (d < bd) { bd = d; best = k; }
			}
			const s = sum[best];
			s[0] += r; s[1] += g; s[2] += b; s[3]++;
		}
		centers = centers.map((c, k) => (sum[k][3] ? [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]] : c));
	}
	const out = [];
	for (const [r, g, b] of centers) {
		const c = to565(Math.round(r), Math.round(g), Math.round(b));
		if (!out.includes(c)) out.push(c);
	}
	return out;
}

// rgba: the picture already at the screen's size (w x h, RGBA bytes). colors: at most this many; dither: spread each
// pixel's rounding error to its neighbors (Floyd-Steinberg, the rows in alternate directions, at 85 %: smooth shading
// without speckles in flat areas). The palette in RGB565, as the radio shows it
export function quantize(rgba, w, h, { colors = COLORS, dither = true, flags = FLAG_TEXT } = {}) {
	const pal = choosePalette(rgba, colors);
	if (!pal.length) pal.push(0);
	const rgb = pal.map(from565);
	const exact = new Map(pal.map((c, i) => [c, i]));
	const nearest = (r, g, b) => {
		let best = 0, bd = Infinity;
		for (let i = 0; i < rgb.length; i++) {
			const dr = r - rgb[i][0], dg = g - rgb[i][1], db = b - rgb[i][2];
			const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
			if (d < bd) { bd = d; best = i; }
		}
		return best;
	};
	const pixels = new Uint8Array(w * h);
	const err = new Float32Array(w * h * 3);
	const STRENGTH = 0.85;
	for (let y = 0; y < h; y++) {
		const back = dither && (y & 1) === 1, dir = back ? -1 : 1;
		for (let n = 0; n < w; n++) {
			const x = back ? w - 1 - n : n;
			const i = y * w + x;
			const r0 = rgba[i * 4], g0 = rgba[i * 4 + 1], b0 = rgba[i * 4 + 2];
			const hit = exact.get(to565(r0, g0, b0));
			const r = r0 + err[i * 3], g = g0 + err[i * 3 + 1], b = b0 + err[i * 3 + 2];
			// A pixel of a palette color stays that color (flat areas stay flat); its error isn't carried on
			const k = hit !== undefined && Math.abs(err[i * 3]) + Math.abs(err[i * 3 + 1]) + Math.abs(err[i * 3 + 2]) < 48 ? hit : nearest(r, g, b);
			pixels[i] = k;
			if (!dither || hit === k) continue;
			const e = [(r - rgb[k][0]) * STRENGTH, (g - rgb[k][1]) * STRENGTH, (b - rgb[k][2]) * STRENGTH];
			const spread = (dx, dy, f) => {
				const xx = x + dx * dir, yy = y + dy;
				if (xx < 0 || xx >= w || yy >= h) return;
				const j = (yy * w + xx) * 3;
				err[j] += e[0] * f; err[j + 1] += e[1] * f; err[j + 2] += e[2] * f;
			};
			spread(1, 0, 7 / 16); spread(-1, 1, 3 / 16); spread(0, 1, 5 / 16); spread(1, 1, 1 / 16);
		}
	}
	const palette = Array.from({ length: 16 }, (_, i) => pal[i] ?? 0);
	return { w, h, colors: pal.length, flags, palette, pixels };
}

// The picture as RGBA bytes (a preview)
export function toRGBA(img) {
	const out = new Uint8ClampedArray(img.w * img.h * 4);
	const rgb = img.palette.map(from565);
	for (let i = 0; i < img.w * img.h; i++) {
		const [r, g, b] = rgb[img.pixels[i]] ?? [0, 0, 0];
		out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b; out[i * 4 + 3] = 255;
	}
	return out;
}

// Bytes the picture takes in the radio
export const imageBytes = (img) => HDR + 8 + img.h * ((img.w + 1) >> 1);
