// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR's header, its FEC and the slow data (core/dstar/dstar.h). The header vectors are what the MMDVM modem
// firmware sends for the same header (its DStarTX.cpp, run off line), laid out as core/dstar has the header's 660
// air bits: interoperable with the repeaters and hotspots that run it
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../../core/dstar/dstar.h"

static int fails;
#define CHECK(c, ...) do { if (!(c)) { fails++; printf("FAIL %s:%d: ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)

static void hex(const char *s, uint8_t *out, unsigned n)
{
	for (unsigned i = 0; i < n; i++) {
		unsigned v;
		sscanf(s + 2 * i, "%2x", &v);
		out[i] = (uint8_t)v;
	}
}

static const struct {
	uint8_t flags[3];
	const char *rpt2, *rpt1, *ur, *my, *sfx;
	const char *hdr, *air;
} V[] = {
	{ { 0, 0, 0 }, "DIRECT", "DIRECT", "CQCQCQ", "N0CALL", "ID51",
	  "0000004449524543542020444952454354202043514351435120204e3043414c4c2020494435311c55",
	  "38cddb4140fc7ba8a050a51cbba0b15e0b621bf64106d9369eabb2c213cc27f05f039e582a9899d8033df7a063c5eaf8d39667ff1c8edce79defec2ed0ab50ab7e222b071253c909d26a84e04a771bae49be00" },
	{ { 0x40, 0, 0 }, "W1ABC  G", "W1ABC  B", "CQCQCQ", "N0CALL", "",
	  "4000005731414243202047573141424320204243514351435120204e3043414c4c202020202020590c",
	  "eccfdb846dfcab20b250e395ba20a9440b2133f67102c8365332b3c207c6a7bfee03665c3b181af0022dd2a3e3ab6ff8afbc67df0da9dc74b1ee444ad9ab71a97e3e070712bbcd09944684d40b765b674bbe09" },
};

static void to_soft(const uint8_t air[DSTAR_HEADER_AIR_BYTES], int8_t soft[DSTAR_HEADER_BITS])
{
	for (int a = 0; a < DSTAR_HEADER_BITS; a++)
		soft[a] = ((air[a >> 3] >> (a & 7)) & 1) ? 96 : -96;
}

static void test_header(void)
{
	for (unsigned v = 0; v < sizeof V / sizeof V[0]; v++) {
		dstar_header_t h;
		uint8_t b[DSTAR_HEADER_BYTES], want[DSTAR_HEADER_BYTES], air[DSTAR_HEADER_AIR_BYTES], want_air[DSTAR_HEADER_AIR_BYTES];

		memcpy(h.flags, V[v].flags, 3);
		dstar_field_set(h.rpt2, DSTAR_CALL_LEN, V[v].rpt2);
		dstar_field_set(h.rpt1, DSTAR_CALL_LEN, V[v].rpt1);
		dstar_field_set(h.ur, DSTAR_CALL_LEN, V[v].ur);
		dstar_field_set(h.my, DSTAR_CALL_LEN, V[v].my);
		dstar_field_set(h.sfx, DSTAR_SUFFIX_LEN, V[v].sfx);
		dstar_header_pack(&h, b);
		hex(V[v].hdr, want, sizeof want);
		CHECK(!memcmp(b, want, sizeof b), "vector %u: the header's bytes and CRC", v);
		dstar_header_encode(b, air);
		hex(V[v].air, want_air, sizeof want_air);
		CHECK(!memcmp(air, want_air, sizeof air), "vector %u: the air bits as MMDVM sends them", v);

		// Back, clean and with errors
		int8_t soft[DSTAR_HEADER_BITS];
		uint8_t back[DSTAR_HEADER_BYTES];
		to_soft(air, soft);
		CHECK(dstar_header_decode(soft, back) == 0 && !memcmp(back, b, sizeof b), "vector %u: decoded clean", v);
		srand(1234 + v);
		for (int trial = 0; trial < 200; trial++) {
			to_soft(air, soft);
			// errors spread over the frame: 1 in 100 bits, what a K = 3 code is for
			int n = 0;
			for (int a = 0; a < DSTAR_HEADER_BITS; a++)
				if (rand() % 100 == 0) {
					soft[a] = (int8_t)-soft[a];
					n++;
				}
			int e = dstar_header_decode(soft, back);
			CHECK(e >= 0 && !memcmp(back, b, sizeof b), "vector %u trial %d: %d errors not corrected (%d)", v, trial, n, e);
		}
		// A burst of 20 in a row
		to_soft(air, soft);
		for (int a = 300; a < 320; a++)
			soft[a] = (int8_t)-soft[a];
		CHECK(dstar_header_decode(soft, back) >= 0 && !memcmp(back, b, sizeof b), "vector %u: a 20-bit burst", v);
		// Unpack gives the fields back
		dstar_header_t u;
		char call[DSTAR_CALL_LEN + 1];
		CHECK(dstar_header_unpack(back, &u), "vector %u: CRC", v);
		dstar_field_get(u.my, DSTAR_CALL_LEN, call);
		CHECK(!strcmp(call, V[v].my), "vector %u: MY %s", v, call);
		// Noise is rejected
		for (int a = 0; a < DSTAR_HEADER_BITS; a++)
			soft[a] = (int8_t)((rand() & 1) ? 96 : -96);
		CHECK(dstar_header_decode(soft, back) < 0, "vector %u: noise passed the CRC", v);
	}
}

static void test_fields(void)
{
	char f[DSTAR_CALL_LEN], out[DSTAR_CALL_LEN + 1];

	dstar_field_set(f, DSTAR_CALL_LEN, "n0call");
	CHECK(!memcmp(f, "N0CALL  ", 8), "upper case, space padded");
	dstar_field_get(f, DSTAR_CALL_LEN, out);
	CHECK(!strcmp(out, "N0CALL"), "trailing spaces cut: %s", out);
	dstar_field_set(f, DSTAR_CALL_LEN, "W1ABCDEFGH");
	CHECK(!memcmp(f, "W1ABCDEF", 8), "cut to the field");
}

static void test_slow(void)
{
	dstar_header_t h;
	uint8_t b[DSTAR_HEADER_BYTES];

	memset(&h, 0, sizeof h);
	dstar_field_set(h.rpt2, DSTAR_CALL_LEN, "DIRECT");
	dstar_field_set(h.rpt1, DSTAR_CALL_LEN, "DIRECT");
	dstar_field_set(h.ur, DSTAR_CALL_LEN, "CQCQCQ");
	dstar_field_set(h.my, DSTAR_CALL_LEN, "N0CALL");
	dstar_field_set(h.sfx, DSTAR_SUFFIX_LEN, "RFDN");
	dstar_header_pack(&h, b);

	dstar_slow_tx_t tx;
	dstar_slow_rx_t rx;
	dstar_slow_tx_init(&tx, b, "Hello from N0CALL");
	dstar_slow_rx_reset(&rx);
	bool text = false, hdr = false;
	uint8_t hb[DSTAR_HEADER_BYTES];
	for (int sf = 0; sf < 3; sf++)
		for (uint8_t f = 0; f < DSTAR_SUPERFRAME; f++) {
			uint8_t s[DSTAR_SLOW_BYTES];

			dstar_slow_tx_next(&tx, f, s);
			if (f == 0)
				CHECK(!memcmp(s, dstar_data_sync, 3), "frame 0 is the data sync");
			int got = dstar_slow_rx_put(&rx, f, s);
			text |= (got & DSTAR_SLOW_GOT_TEXT) != 0;
			if (got & DSTAR_SLOW_GOT_HEADER) {
				hdr = true;
				dstar_slow_rx_header(&rx, hb);	// whole now; later bytes start the next copy
			}
		}
	char t[DSTAR_TEXT_LEN + 1];
	dstar_slow_rx_text(&rx, t);
	CHECK(text && !strcmp(t, "Hello from N0CALL"), "text message: %s", t);
	CHECK(hdr && !memcmp(hb, b, sizeof hb), "the header from the slow data");
	// The first slow data half scrambled as Icom radios send a fill block: 66 66 66 ^ 70 4F 93
	dstar_slow_tx_init(&tx, b, NULL);
	tx.block = 9;		// the fill block of the first cycle
	uint8_t s[DSTAR_SLOW_BYTES];
	dstar_slow_tx_next(&tx, 1, s);
	CHECK(s[0] == (0x66 ^ 0x70) && s[1] == (0x66 ^ 0x4F) && s[2] == (0x66 ^ 0x93), "fill, scrambled");
}

int main(void)
{
	test_header();
	test_fields();
	test_slow();
	if (fails) {
		printf("dstarTest: %d failures\n", fails);
		return 1;
	}
	printf("dstarTest: ok\n");
	return 0;
}
