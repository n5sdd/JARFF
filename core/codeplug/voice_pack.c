// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson
// The voice pack (voice_pack.h)
#include <string.h>
#include "codeplug/voice_pack.h"
#include "codeplug/boot_image.h"
#include "radio/beep.h"

#if CONFIG_VOICE_PROMPTS
#define HDR	(16u + 2u * VOICE_WORDS)

bool voice_pack_say_channel(uint16_t number, uint8_t level, bool shared)
{
	uint32_t at, len;
	uint8_t h[HDR];
	if (!custom_block_find(VOICE_PACK_TYPE, &at, &len) || len < HDR || !boot_image_read(at, h, HDR) ||
	    memcmp(h, "N5VP", 4) != 0 || h[4] != 1u || h[5] != VOICE_WORDS) {
		return false;
	}
	beep_word_t all[VOICE_WORDS], said[VOICE_MAX];
	uint32_t off = HDR;
	for (unsigned i = 0; i < VOICE_WORDS; i++) {
		all[i].len = (uint16_t)(h[16 + 2 * i] | (h[17 + 2 * i] << 8));
		all[i].off = at + off;
		off += all[i].len;
	}
	if (off > len) {
		return false;
	}
	uint8_t digits[5], d = 0, n = 0;
	do {
		digits[d++] = (uint8_t)(number % 10u);
		number /= 10u;
	} while (number != 0u && d < sizeof digits);
	said[n++] = all[VOICE_CHANNEL];
	while (d != 0u && n < VOICE_MAX) {
		said[n++] = all[digits[--d]];
	}
	beep_say(said, n, boot_image_read, level, shared);
	return true;
}
#else
bool voice_pack_say_channel(uint16_t number, uint8_t level, bool shared)
{
	(void)number;
	(void)level;
	(void)shared;
	return false;
}
#endif
