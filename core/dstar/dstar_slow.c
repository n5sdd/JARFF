// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR slow data (dstar.h, docs/spec/dstar.md 5): the text message and the header again, for a receiver that came
// in after the header
#include "dstar.h"

#include <string.h>

// What is sent, block by block: the text message's four quarters (when there is one), then the header in nine
// blocks (eight of 5 bytes, one of 1) and a fill block, again and again
#define HDR_BLOCKS	9
#define CYCLE		(HDR_BLOCKS + 1)

void dstar_slow_tx_init(dstar_slow_tx_t *s, const uint8_t hdr[DSTAR_HEADER_BYTES], const char *text)
{
	memset(s, 0, sizeof *s);
	memcpy(s->hdr, hdr, DSTAR_HEADER_BYTES);
	memset(s->text, ' ', sizeof s->text);
	for (unsigned i = 0; text && text[i] && i < DSTAR_TEXT_LEN; i++) {
		s->text[i] = (uint8_t)text[i];
		s->has_text = true;
	}
}

static void make_block(dstar_slow_tx_t *s)
{
	uint16_t b = s->block++;
	uint16_t ntext = s->has_text ? 4u : 0u;

	memset(s->cur, DSTAR_SLOW_FILL, sizeof s->cur);
	if (b < ntext) {
		s->cur[0] = (uint8_t)(DSTAR_SLOW_TEXT | b);
		memcpy(s->cur + 1, s->text + 5u * b, 5);
		return;
	}
	uint16_t h = (uint16_t)((b - ntext) % CYCLE);
	if (h < HDR_BLOCKS) {
		uint16_t at = (uint16_t)(5u * h);
		uint16_t left = (uint16_t)(DSTAR_HEADER_BYTES - at);
		uint8_t n = (uint8_t)(left < 5u ? left : 5u);

		s->cur[0] = (uint8_t)(DSTAR_SLOW_HEADER | n);
		memcpy(s->cur + 1, s->hdr + at, n);
	}
}

void dstar_slow_tx_next(dstar_slow_tx_t *s, uint8_t frame, uint8_t out[DSTAR_SLOW_BYTES])
{
	if (frame == 0) {
		memcpy(out, dstar_data_sync, DSTAR_SLOW_BYTES);
		return;
	}
	if (frame & 1u)
		make_block(s);
	const uint8_t *half = s->cur + ((frame & 1u) ? 0 : 3);
	for (unsigned i = 0; i < DSTAR_SLOW_BYTES; i++)
		out[i] = (uint8_t)(half[i] ^ dstar_slow_scramble[i]);
}

void dstar_slow_rx_reset(dstar_slow_rx_t *s)
{
	memset(s, 0, sizeof *s);
	memset(s->text, ' ', sizeof s->text);
}

static int block_in(dstar_slow_rx_t *s)
{
	uint8_t type = (uint8_t)(s->blk[0] & 0xF0u), n = (uint8_t)(s->blk[0] & 0x0Fu);

	if (type == DSTAR_SLOW_TEXT && n < 4) {
		memcpy(s->text + 5u * n, s->blk + 1, 5);
		uint8_t had = s->text_have;

		s->text_have |= (uint8_t)(1u << n);
		return (s->text_have == 0x0F && had != 0x0F) || (had == 0x0F && n == 3) ? DSTAR_SLOW_GOT_TEXT : 0;
	}
	if (type == DSTAR_SLOW_HEADER && n >= 1 && n <= 5) {
		// The newest header bytes in a ring; a header is whole when the last 41 hold its CRC
		for (uint8_t i = 0; i < n; i++) {
			s->hring[s->hpos] = s->blk[1 + i];
			s->hpos = (uint8_t)((s->hpos + 1u) % DSTAR_HEADER_BYTES);
			if (s->hn < DSTAR_HEADER_BYTES)
				s->hn++;
		}
		if (s->hn == DSTAR_HEADER_BYTES) {
			uint8_t h[DSTAR_HEADER_BYTES];
			dstar_header_t hd;

			dstar_slow_rx_header(s, h);
			if (dstar_header_unpack(h, &hd))
				return DSTAR_SLOW_GOT_HEADER;
		}
	}
	return 0;
}

int dstar_slow_rx_put(dstar_slow_rx_t *s, uint8_t frame, const uint8_t in[DSTAR_SLOW_BYTES])
{
	if (frame == 0) {
		s->first_half = false;	// a block never spans the sync
		return 0;
	}
	uint8_t d[DSTAR_SLOW_BYTES];
	for (unsigned i = 0; i < DSTAR_SLOW_BYTES; i++)
		d[i] = (uint8_t)(in[i] ^ dstar_slow_scramble[i]);
	if (frame & 1u) {
		memcpy(s->blk, d, DSTAR_SLOW_BYTES);
		s->first_half = true;
		return 0;
	}
	if (!s->first_half)
		return 0;		// its first half was lost
	memcpy(s->blk + 3, d, DSTAR_SLOW_BYTES);
	s->first_half = false;
	return block_in(s);
}

void dstar_slow_rx_text(const dstar_slow_rx_t *s, char out[DSTAR_TEXT_LEN + 1])
{
	dstar_field_get((const char *)s->text, DSTAR_TEXT_LEN, out);
}

void dstar_slow_rx_header(const dstar_slow_rx_t *s, uint8_t out[DSTAR_HEADER_BYTES])
{
	// oldest first: the ring's next write position holds the oldest byte
	for (uint8_t i = 0; i < DSTAR_HEADER_BYTES; i++)
		out[i] = s->hring[(s->hpos + i) % DSTAR_HEADER_BYTES];
}
