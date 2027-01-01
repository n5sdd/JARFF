// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// The D-STAR radio header and its FEC (dstar.h, docs/spec/dstar.md 3)
#include "dstar.h"

#include <string.h>

const uint8_t dstar_data_sync[DSTAR_SLOW_BYTES] = { 0x55, 0x2D, 0x16 };
const uint8_t dstar_slow_scramble[DSTAR_SLOW_BYTES] = { 0x70, 0x4F, 0x93 };
const uint8_t dstar_end_pattern[6] = { 0x55, 0x55, 0x55, 0x55, 0xC8, 0x7A };
// 0101 then 0101 0111 0110 0101 0000, least significant bit first
const uint8_t dstar_header_sync[3] = { 0xAA, 0x6E, 0x0A };

uint16_t dstar_crc(const uint8_t *b, unsigned n)
{
	uint16_t c = 0xFFFFu;

	for (unsigned i = 0; i < n; i++) {
		c ^= b[i];
		for (int k = 0; k < 8; k++)
			c = (c & 1u) ? (uint16_t)((c >> 1) ^ 0x8408u) : (uint16_t)(c >> 1);
	}
	return (uint16_t)~c;
}

void dstar_header_pack(const dstar_header_t *h, uint8_t b[DSTAR_HEADER_BYTES])
{
	memcpy(b, h->flags, 3);
	memcpy(b + 3, h->rpt2, DSTAR_CALL_LEN);
	memcpy(b + 11, h->rpt1, DSTAR_CALL_LEN);
	memcpy(b + 19, h->ur, DSTAR_CALL_LEN);
	memcpy(b + 27, h->my, DSTAR_CALL_LEN);
	memcpy(b + 35, h->sfx, DSTAR_SUFFIX_LEN);
	uint16_t c = dstar_crc(b, 39);
	b[39] = (uint8_t)c;
	b[40] = (uint8_t)(c >> 8);
}

bool dstar_header_unpack(const uint8_t b[DSTAR_HEADER_BYTES], dstar_header_t *h)
{
	memcpy(h->flags, b, 3);
	memcpy(h->rpt2, b + 3, DSTAR_CALL_LEN);
	memcpy(h->rpt1, b + 11, DSTAR_CALL_LEN);
	memcpy(h->ur, b + 19, DSTAR_CALL_LEN);
	memcpy(h->my, b + 27, DSTAR_CALL_LEN);
	memcpy(h->sfx, b + 35, DSTAR_SUFFIX_LEN);
	uint16_t c = dstar_crc(b, 39);
	return b[39] == (uint8_t)c && b[40] == (uint8_t)(c >> 8);
}

void dstar_field_set(char *field, unsigned len, const char *s)
{
	unsigned i = 0;

	for (; s && s[i] && i < len; i++) {
		char ch = s[i];
		field[i] = (ch >= 'a' && ch <= 'z') ? (char)(ch - 32) : ch;
	}
	for (; i < len; i++)
		field[i] = ' ';
}

void dstar_field_get(const char *field, unsigned len, char *out)
{
	unsigned n = len;

	while (n > 0 && (field[n - 1] == ' ' || field[n - 1] == '\0'))
		n--;
	for (unsigned i = 0; i < n; i++)
		out[i] = (field[i] >= 0x20 && field[i] < 0x7F) ? field[i] : '?';
	out[n] = '\0';
}

// Coded bit i (two per input bit: the 7 generator's, then the 5's) goes to air bit `dst(i)`: 24 rows, the first 12
// of 28 bits, the rest of 27, read row by row; written column by column
static uint16_t dst(uint16_t i)
{
	uint16_t col = i / 24u, row = i % 24u;

	return (uint16_t)(col + (row < 12u ? row * 28u : 336u + (row - 12u) * 27u));
}

// The scrambler's bit for air bit a: x^7 + x^4 + 1 from all ones, a bit a step
static void pn_bits(uint8_t pn[DSTAR_HEADER_AIR_BYTES])
{
	uint8_t st = 0x7F;

	memset(pn, 0, DSTAR_HEADER_AIR_BYTES);
	for (uint16_t a = 0; a < DSTAR_HEADER_BITS; a++) {
		uint8_t b = (uint8_t)(((st >> 6) ^ (st >> 3)) & 1u);

		st = (uint8_t)(((st << 1) | b) & 0x7Fu);
		pn[a >> 3] |= (uint8_t)(b << (a & 7u));
	}
}

static inline uint8_t bit_at(const uint8_t *b, uint16_t i)
{
	return (uint8_t)((b[i >> 3] >> (i & 7u)) & 1u);
}

void dstar_header_encode(const uint8_t b[DSTAR_HEADER_BYTES], uint8_t air[DSTAR_HEADER_AIR_BYTES])
{
	uint8_t d1 = 0, d2 = 0;

	pn_bits(air);		// the scrambler first: coded bits XOR into it
	for (uint16_t n = 0; n < DSTAR_HEADER_BITS / 2u; n++) {
		uint8_t d = n < DSTAR_HEADER_BYTES * 8u ? bit_at(b, n) : 0;	// two tail bits of zero
		uint8_t g1 = (uint8_t)(d ^ d1 ^ d2), g0 = (uint8_t)(d ^ d2);
		uint16_t a1 = dst((uint16_t)(2u * n)), a0 = dst((uint16_t)(2u * n + 1u));

		air[a1 >> 3] ^= (uint8_t)(g1 << (a1 & 7u));
		air[a0 >> 3] ^= (uint8_t)(g0 << (a0 & 7u));
		d2 = d1;
		d1 = d;
	}
}

// Viterbi over the 4 states (d1 | d2 << 1), soft metric: the path's sum of agreeing soft values, largest wins. A
// state's two predecessors differ only in d2, so a survivor is that one bit: 4 bits a step, 330 steps
int dstar_header_decode(const int8_t soft[DSTAR_HEADER_BITS], uint8_t b[DSTAR_HEADER_BYTES])
{
	uint8_t pn[DSTAR_HEADER_AIR_BYTES];
	int32_t m[4] = { 0, -1000000, -1000000, -1000000 };
	static uint8_t surv[DSTAR_HEADER_BITS / 2];	// a decode at a time (the provider's task)

	pn_bits(pn);
	for (uint16_t n = 0; n < DSTAR_HEADER_BITS / 2u; n++) {
		uint16_t a1 = dst((uint16_t)(2u * n)), a0 = dst((uint16_t)(2u * n + 1u));
		int s1 = soft[a1], s0 = soft[a0];
		// descrambled: a 1 in the scrambler flips the sign
		if (bit_at(pn, a1))
			s1 = -s1;
		if (bit_at(pn, a0))
			s0 = -s0;
		int32_t nm[4] = { -2000000, -2000000, -2000000, -2000000 };
		uint8_t from[4] = { 0, 0, 0, 0 };

		for (uint8_t st = 0; st < 4; st++) {
			uint8_t d1 = st & 1u, d2 = (uint8_t)(st >> 1);

			for (uint8_t d = 0; d < 2; d++) {
				if (n >= DSTAR_HEADER_BYTES * 8u && d)
					continue;	// the tail is zeros
				uint8_t g1 = (uint8_t)(d ^ d1 ^ d2), g0 = (uint8_t)(d ^ d2);
				int32_t v = m[st] + (g1 ? s1 : -s1) + (g0 ? s0 : -s0);
				uint8_t ns = (uint8_t)(d | (d1 << 1));

				if (v > nm[ns]) {
					nm[ns] = v;
					from[ns] = st;
				}
			}
		}
		surv[n] = 0;
		for (uint8_t st = 0; st < 4; st++) {
			m[st] = nm[st];
			surv[n] |= (uint8_t)((from[st] >> 1) << st);
		}
	}
	// Trace back from state 0 (the tail): a state's newest bit is its d1 (bit 0)
	memset(b, 0, DSTAR_HEADER_BYTES);
	uint8_t st = 0;
	int errs = 0;
	for (int n = DSTAR_HEADER_BITS / 2 - 1; n >= 0; n--) {
		uint8_t d = st & 1u;
		uint8_t prev = (uint8_t)((st >> 1) | (((surv[n] >> st) & 1u) << 1));
		uint8_t d1 = prev & 1u, d2 = (uint8_t)(prev >> 1);
		uint8_t g1 = (uint8_t)(d ^ d1 ^ d2), g0 = (uint8_t)(d ^ d2);
		uint16_t a1 = dst((uint16_t)(2u * n)), a0 = dst((uint16_t)(2u * n + 1u));
		uint8_t h1 = (uint8_t)((soft[a1] > 0) ^ bit_at(pn, a1)), h0 = (uint8_t)((soft[a0] > 0) ^ bit_at(pn, a0));

		errs += (h1 != g1) + (h0 != g0);
		if (n < (int)(DSTAR_HEADER_BYTES * 8u) && d)
			b[n >> 3] |= (uint8_t)(1u << (n & 7));
		st = prev;
	}
	dstar_header_t h;
	return dstar_header_unpack(b, &h) ? errs : -1;
}
