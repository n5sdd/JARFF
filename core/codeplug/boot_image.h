// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// The startup picture (docs/fork/04-programming.md, docs/spec/open-firmware-cps.md 7.4): a block of the custom data
// area at flash image 0x00000 (the OpenGD77 "custom data": magic, version, then blocks of type and length), of our own
// type, so another firmware's walk passes over it. The Codeplug Editor writes it with the codeplug; the boot screen
// draws it in place of the N5SDD mark.
//
// The block's data (little endian):
//   0  4   magic "N5BI"
//   4  2   width, 6 2 height (pixels; the radio's screen, the safe area on the DM-32UV)
//   8  1   bits per pixel: 4
//   9  1   colors used (1..16)
//   10 1   flags: BOOT_IMAGE_TEXT (0x01), the boot text lines and the version drawn over its bottom; 0x02 with it, no
//          board and version line (v0.4.4)
//   11 1   0
//   12 4   CRC-32 (storage_crc32) of bytes 16 to the end
//   16 32  palette: 16 RGB565 colors
//   48     pixels: rows top to bottom, (width + 1) / 2 bytes each, the left pixel in the high nibble
#ifndef RFOUNDRY_BOOT_IMAGE_H
#define RFOUNDRY_BOOT_IMAGE_H

#include <stdbool.h>
#include <stdint.h>

#define BOOT_IMAGE_TYPE		0x4E354231u	// the block's type, bytes "1B5N"
#define BOOT_IMAGE_MAGIC	0x4942354Eu	// "N5BI"
#define BOOT_IMAGE_HDR		48u
#define BOOT_IMAGE_MAX_SIDE	480u
#define BOOT_IMAGE_TEXT		0x01u
#define CUSTOM_AREA_SIZE	0x10000u	// the custom data area: flash image 0x00000 to 0x0FFFF

typedef struct {
	uint16_t w, h;
	uint8_t colors, flags;
	uint16_t palette[16];
	uint32_t pixels;	// where the pixel rows start in the custom data area
} boot_image_t;

// The stored picture, checked (sizes, CRC). False when there is none or it is damaged
// The data of the custom data area's first block of a type: its offset and length
bool custom_block_find(uint32_t type, uint32_t *at, uint32_t *len);
bool boot_image_find(boot_image_t *out);
// Bytes of the custom data area (the pixel rows: boot_image_t.pixels on)
bool boot_image_read(uint32_t off, void *buf, uint32_t len);

#endif
