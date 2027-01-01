// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR's call layer (core/dstar/dstar_call.h): a transmission's symbols through the framer (core/air/air_framer.c)
// into the receiver. The header, every voice frame in order, the slow data's text and header, the end; a receiver
// that comes in during the call; noise
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../../core/dstar/dstar_call.h"
#include "../../core/air/air_syms.h"

static int fails;
#define CHECK(c, ...) do { if (!(c)) { fails++; printf("FAIL %s:%d: ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)

#define MAX_SYMS	200000
static uint8_t tx_air[MAX_SYMS];	// one dibit a byte
static uint32_t tx_n;
#define NVOICE		150		// 3 s
static uint8_t voice[NVOICE][DSTAR_VOICE_BYTES];

static struct {
	int starts, updates, ends;
	bool late, have_header;
	char my[9], ur[9], text[21];
	uint32_t n;
	uint8_t frames[NVOICE + 4][DSTAR_VOICE_BYTES];
} got;

static void on_start(const dstar_call_t *c, void *ctx)
{
	(void)ctx;
	got.starts++;
	got.late = c->late;
	got.have_header = c->have_header;
	if (c->have_header) {
		dstar_field_get(c->hdr.my, 8, got.my);
		dstar_field_get(c->hdr.ur, 8, got.ur);
	}
}

static void on_update(const dstar_call_t *c, void *ctx)
{
	(void)ctx;
	got.updates++;
	if (c->have_header) {
		got.have_header = true;
		dstar_field_get(c->hdr.my, 8, got.my);
		dstar_field_get(c->hdr.ur, 8, got.ur);
	}
	strcpy(got.text, c->text);
}

static void on_voice(const uint8_t v[DSTAR_VOICE_BYTES], void *ctx)
{
	(void)ctx;
	if (got.n < NVOICE + 4)
		memcpy(got.frames[got.n], v, DSTAR_VOICE_BYTES);
	got.n++;
}

static void on_end(void *ctx)
{
	(void)ctx;
	got.ends++;
}

static const dstar_call_sink_t sink = { on_start, on_update, on_voice, on_end };

static void transmit(const char *my, const char *text)
{
	static dstar_call_tx_t t;
	dstar_header_t h;
	uint8_t silence[DSTAR_VOICE_BYTES] = { 0x9E, 0x8D, 0x32, 0x88, 0x26, 0x1A, 0x3F, 0x61, 0xE8 };

	memset(&h, 0, sizeof h);
	dstar_field_set(h.rpt2, 8, "DIRECT");
	dstar_field_set(h.rpt1, 8, "DIRECT");
	dstar_field_set(h.ur, 8, "CQCQCQ");
	dstar_field_set(h.my, 8, my);
	dstar_field_set(h.sfx, 4, "RFDN");
	srand(42);
	for (int i = 0; i < NVOICE; i++)
		for (int k = 0; k < DSTAR_VOICE_BYTES; k++)
			voice[i][k] = (uint8_t)rand();
	tx_n = 0;
	// noise ahead of it
	for (int i = 0; i < 500; i++)
		tx_air[tx_n++] = (rand() & 1) ? 1 : 3;
	dstar_call_tx_begin(&t, &h, text);
	int nv = 0;
	bool ended = false;
	while (!dstar_call_tx_done(&t) && tx_n < MAX_SYMS - 1000) {
		uint16_t first, n = dstar_call_tx_ready(&t, &first);

		if (n) {
			for (uint16_t i = 0; i < n; i++)
				tx_air[tx_n++] = air_sym_get(dstar_call_tx_syms(&t), (uint16_t)(first + i));
			dstar_call_tx_sent(&t, n);
			continue;
		}
		if (nv < NVOICE)
			CHECK(dstar_call_tx_voice(&t, voice[nv++]), "a voice frame taken");
		else if (!ended) {
			dstar_call_tx_end(&t, silence);
			ended = true;
		}
	}
	// noise after it
	for (int i = 0; i < 2000; i++)
		tx_air[tx_n++] = (rand() & 1) ? 1 : 3;
}

static dstar_call_stats_t receive(uint32_t from, int flip_every, bool soft)
{
	static uint8_t fbuf[(DSTAR_UNIT_SYMS + 3) / 4];
	static int8_t fsoft[DSTAR_UNIT_SYMS];
	static dstar_call_rx_t c;
	air_framer_t fr;

	memset(&got, 0, sizeof got);
	dstar_call_rx_init(&c, &sink, NULL);
	air_framer_init(&fr, &dstar_air_mode, &c, fbuf, fsoft, DSTAR_UNIT_SYMS);
	for (uint32_t at = from; at < tx_n; at += 48) {
		uint8_t hard[12] = { 0 };
		int8_t sv[48];
		uint16_t n = (uint16_t)(tx_n - at < 48 ? tx_n - at : 48);
		air_chunk_t ch = { .t_us = at * 208u, .nsyms = n, .sync_at = -1, .hard = hard, .soft = soft ? sv : NULL };

		for (uint16_t i = 0; i < n; i++) {
			uint8_t d = tx_air[at + i];
			if (flip_every && (at + i) % (uint32_t)flip_every == 7)
				d = d == 1 ? 3 : 1;
			air_sym_put(hard, i, d);
			sv[i] = (int8_t)(air_sym_level(d) * 32);
		}
		air_framer_rx(&fr, &ch);
	}
	return c.stats;
}

static bool in_order(uint32_t first_rx, uint32_t first, uint32_t n)
{
	for (uint32_t i = 0; i < n; i++)
		if (memcmp(got.frames[first_rx + i], voice[first + i], DSTAR_VOICE_BYTES))
			return false;
	return true;
}

static void test_patterns(void)
{
	// The profile's patterns are the bits on air (dstar.h)
	const uint8_t *bits[2] = { dstar_data_sync, dstar_header_sync };
	for (int s = 0; s < 2; s++) {
		const air_sync_t *y = &dstar_air_mode.profile.sync[s];
		bool ok = y->nsyms == 24;
		for (int i = 0; i < 24; i++) {
			uint8_t b = (uint8_t)((bits[s][i >> 3] >> (i & 7)) & 1);
			ok &= air_sym_get(y->syms, (uint16_t)i) == (b ? 1 : 3);
		}
		CHECK(ok, "sync %d is its bits on air", s);
	}
}

int main(void)
{
	test_patterns();
	transmit("N0CALL", "Hello from N0CALL");

	for (int soft = 0; soft < 2; soft++) {
		dstar_call_stats_t st = receive(0, 0, soft);
		CHECK(got.starts == 1 && got.ends == 1 && !got.late, "soft %d: one call from its header (%d %d)", soft, got.starts, got.ends);
		CHECK(!strcmp(got.my, "N0CALL") && !strcmp(got.ur, "CQCQCQ"), "soft %d: MY %s UR %s", soft, got.my, got.ur);
		// the last frame is the silence the end finished with
		CHECK(got.n == NVOICE + 1 && in_order(0, 0, NVOICE), "soft %d: %u voice frames in order", soft, got.n);
		CHECK(!strcmp(got.text, "Hello from N0CALL"), "soft %d: text %s", soft, got.text);
		CHECK(st.ends == 1 && st.headers == 1, "soft %d: ended by its end pattern (%u)", soft, st.ends);
	}

	// Errors on air: one symbol in 150 flipped
	{ dstar_call_stats_t e = receive(0, 150, true);
	  if (getenv("DBG")) printf("err: starts %d late %d my %s n %u ends %d | calls %u hdr %u hfail %u ends %u lost %u\n", got.starts, got.late, got.my, got.n, got.ends, e.calls, e.headers, e.header_fail, e.ends, e.lost); }
	CHECK(got.starts == 1 && !strcmp(got.my, "N0CALL"), "with errors: the header still read");
	CHECK(got.n >= NVOICE, "with errors: %u frames", got.n);

	// Late entry: from 1.2 s into the call (no header): the second data sync starts it, the slow data names it
	uint32_t from = 500 + DSTAR_PREAMBLE_BITS + 24 + 660 + 60u * 96u + 10u;
	receive(from, 0, true);
	CHECK(got.starts == 1 && got.late, "late entry: joined (%d)", got.starts);
	CHECK(got.have_header && !strcmp(got.my, "N0CALL"), "late entry: the header from the slow data (%s)", got.my);
	CHECK(got.ends == 1, "late entry: ended");
	// It joined at a frame 0: the frames from there on, in order
	if (got.n > 10) {
		uint32_t k = NVOICE - got.n + 1;	// the frames it heard, the silence frame last
		CHECK(in_order(0, k, got.n - 1), "late entry: frames %u.. in order", k);
	}

	// Noise alone: no call
	tx_n = 0;
	for (int i = 0; i < 100000; i++)
		tx_air[tx_n++] = (rand() & 1) ? 1 : 3;
	receive(0, 0, true);
	CHECK(got.starts == 0, "noise: %d calls", got.starts);

	if (fails) {
		printf("dstarCallTest: %d failures\n", fails);
		return 1;
	}
	printf("dstarCallTest: ok\n");
	return 0;
}
