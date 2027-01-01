// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson
// JARFF: the voice pack in the custom data area (core/codeplug/voice_pack.h)
import { readArea, writeBlock } from "./bootimage.js";

export const VOICE_TYPE = 0x4E355650;

// {id, data} of a pack's bytes, or null when they are none
export function parseVoicePack(data) {
	if (!data || data.length < 38 || String.fromCharCode(...data.subarray(0, 4)) !== "N5VP" || data[4] !== 1 || data[5] !== 11) {
		return null;
	}
	const id = String.fromCharCode(...data.subarray(8, 16)).replace(/\0+$/, "");
	return { id, data };
}

export const decodeVoicePack = (bytes) => parseVoicePack(readArea(bytes)?.blocks.find((x) => x.type === VOICE_TYPE)?.data);

export const encodeVoicePack = (bytes, pack) => writeBlock(bytes, VOICE_TYPE, pack ? pack.data : null);

export const sameVoice = (x, y) => x === y || (!!x && !!y && x.data.length === y.data.length && x.data.every((v, i) => v === y.data[i]));
