// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// The startup picture (boot_image.h)
#include "codeplug/boot_image.h"
#include "codeplug/codeplug.h"
#include "storage/storage.h"

static const uint8_t CUSTOM_MAGIC[8] = { 'O', 'p', 'e', 'n', 'G', 'D', '7', '7' };

static uint32_t le32(const uint8_t *p)
{
	return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

static uint16_t le16(const uint8_t *p)
{
	return (uint16_t)(p[0] | (p[1] << 8));
}

bool boot_image_read(uint32_t off, void *buf, uint32_t len)
{
	return off < CUSTOM_AREA_SIZE && len <= CUSTOM_AREA_SIZE - off && codeplug_custom_read(off, buf, len);
}

// The data of the area's block of our type: its offset and length
bool custom_block_find(uint32_t want, uint32_t *at, uint32_t *len)
{
	uint8_t h[12];
	if (!boot_image_read(0, h, sizeof h)) {
		return false;
	}
	for (unsigned i = 0; i < sizeof CUSTOM_MAGIC; i++) {
		if (h[i] != CUSTOM_MAGIC[i]) {
			return false;
		}
	}
	uint32_t off = 12;
	for (unsigned n = 0; n < 64 && off + 8u <= CUSTOM_AREA_SIZE; n++) {
		uint8_t b[8];
		if (!boot_image_read(off, b, sizeof b)) {
			return false;
		}
		uint32_t type = le32(b), l = le32(&b[4]);
		if (type == 0xFFFFFFFFu || l == 0xFFFFFFFFu || l == 0u || l > CUSTOM_AREA_SIZE - off - 8u) {
			return false;
		}
		if (type == want) {
			*at = off + 8u;
			*len = l;
			return true;
		}
		off += 8u + l;
	}
	return false;
}

bool boot_image_find(boot_image_t *out)
{
	uint32_t at, len;
	static uint8_t h[BOOT_IMAGE_HDR];	// static: read once at the boot screen, off the UI task's stack
	if (!custom_block_find(BOOT_IMAGE_TYPE, &at, &len) || len < BOOT_IMAGE_HDR || !boot_image_read(at, h, BOOT_IMAGE_HDR) ||
	    le32(h) != BOOT_IMAGE_MAGIC || h[8] != 4u || h[9] < 1u || h[9] > 16u) {
		return false;
	}
	uint16_t w = le16(&h[4]), hh = le16(&h[6]);
	if (w == 0u || hh == 0u || w > BOOT_IMAGE_MAX_SIDE || hh > BOOT_IMAGE_MAX_SIDE) {
		return false;
	}
	uint32_t need = BOOT_IMAGE_HDR + (uint32_t)hh * ((w + 1u) / 2u);
	if (len < need) {
		return false;
	}
	// The CRC over the palette and the pixels, in pieces
	uint32_t crc = storage_crc32(0, &h[16], BOOT_IMAGE_HDR - 16u);
	static uint8_t buf[128];
	for (uint32_t o = BOOT_IMAGE_HDR; o < need;) {
		uint32_t n = need - o < sizeof buf ? need - o : (uint32_t)sizeof buf;
		if (!boot_image_read(at + o, buf, n)) {
			return false;
		}
		crc = storage_crc32(crc, buf, n);
		o += n;
	}
	if (crc != le32(&h[12])) {
		return false;
	}
	out->w = w;
	out->h = hh;
	out->colors = h[9];
	out->flags = h[10];
	for (unsigned i = 0; i < 16u; i++) {
		out->palette[i] = le16(&h[16 + 2 * i]);
	}
	out->pixels = at + BOOT_IMAGE_HDR;
	return true;
}
