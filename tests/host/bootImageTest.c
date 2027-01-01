// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// The startup picture's reader (core/codeplug/boot_image.c): found after the custom data area's other blocks, its
// sizes and CRC checked, a damaged or missing one refused (the boot screen then shows the N5SDD mark)
#include <stdio.h>
#include <string.h>
#include "codeplug/boot_image.h"
#include "storage/storage.h"

static int checks, failures;
#define CHECK(c) do { checks++; if (!(c)) { failures++; printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #c); } } while (0)

static uint8_t area[CUSTOM_AREA_SIZE];
bool codeplug_custom_read(uint32_t off, void *buf, uint32_t len)
{
	if (off > sizeof area || len > sizeof area - off)
		return false;
	memcpy(buf, area + off, len);
	return true;
}

uint32_t storage_crc32(uint32_t crc, const void *buf, uint32_t len)
{
	const uint8_t *p = buf;
	crc = ~crc;
	while (len-- > 0) {
		crc ^= *p++;
		for (int k = 0; k < 8; k++)
			crc = (crc >> 1) ^ (0xEDB88320u & (0u - (crc & 1u)));
	}
	return ~crc;
}

static void put32(uint8_t *b, uint32_t v) { b[0] = v; b[1] = v >> 8; b[2] = v >> 16; b[3] = v >> 24; }
static void put16(uint8_t *b, uint16_t v) { b[0] = v; b[1] = v >> 8; }

// The area: "OpenGD77", version 1, a 4-byte boot melody block, then a w x h picture (pixel = (x + y) % 16)
static uint32_t make(uint16_t w, uint16_t h)
{
	memset(area, 0xFF, sizeof area);
	memcpy(area, "OpenGD77", 8);
	put32(area + 8, 1);
	put32(area + 12, 2);
	put32(area + 16, 4);
	memset(area + 20, 0x11, 4);
	uint32_t stride = (w + 1u) / 2u, len = BOOT_IMAGE_HDR + h * stride, at = 24;
	put32(area + at, BOOT_IMAGE_TYPE);
	put32(area + at + 4, len);
	uint8_t *d = area + at + 8;
	memset(d, 0, len);
	put32(d, BOOT_IMAGE_MAGIC);
	put16(d + 4, w);
	put16(d + 6, h);
	d[8] = 4;
	d[9] = 16;
	d[10] = BOOT_IMAGE_TEXT;
	for (unsigned i = 0; i < 16; i++)
		put16(d + 16 + 2 * i, (uint16_t)(i * 0x1111u));
	for (uint16_t y = 0; y < h; y++)
		for (uint16_t x = 0; x < w; x++) {
			uint8_t v = (uint8_t)((x + y) % 16u), *p = d + BOOT_IMAGE_HDR + y * stride + x / 2u;
			*p = x & 1 ? (uint8_t)((*p & 0xF0u) | v) : (uint8_t)((*p & 0x0Fu) | (v << 4));
		}
	put32(d + 12, storage_crc32(0, d + 16, len - 16));
	return at + 8;
}

int main(void)
{
	boot_image_t b;
	uint32_t data = make(220, 310);
	CHECK(boot_image_find(&b));
	CHECK(b.w == 220 && b.h == 310 && b.colors == 16 && b.flags == BOOT_IMAGE_TEXT && b.palette[3] == 0x3333);
	CHECK(b.pixels == data + BOOT_IMAGE_HDR);
	uint8_t row[110];
	CHECK(boot_image_read(b.pixels + 5 * 110, row, sizeof row) && row[0] == 0x56 && row[1] == 0x78);	// row 5: 5 6 7 8

	area[data + BOOT_IMAGE_HDR + 1000] ^= 0x01;	// a pixel changed: the CRC refuses it
	CHECK(!boot_image_find(&b));
	make(150, 120);
	area[data + 9] = 17;				// more colors than a palette holds
	CHECK(!boot_image_find(&b));
	make(150, 120);
	memcpy(area, "OpenGD78", 8);			// no custom data area
	CHECK(!boot_image_find(&b));
	make(150, 120);
	put32(area + 16, 0xFFFFFFF0u);			// the first block's length past the area: the walk stops
	CHECK(!boot_image_find(&b));
	make(150, 120);
	put32(area + data + 4, 600);			// wider than any screen
	CHECK(!boot_image_find(&b));
	make(160, 128);
	CHECK(boot_image_find(&b) && b.w == 160 && b.h == 128);
	CHECK(!boot_image_read(CUSTOM_AREA_SIZE - 4, row, 8));	// never past the area
	printf("# bootImageTest: %d checks, %s\n", checks, failures ? "FAILED" : "PASSED");
	return failures != 0;
}
