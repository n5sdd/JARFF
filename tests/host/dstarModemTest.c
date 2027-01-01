// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR through the soft modem: a transmission's symbols through the GMSK transmitter (core/air/air_softmodem_tx.c)
// at 24 kHz, noise added, then the soft modem's receiver, the framer and the call layer (core/dstar/dstar_call.h).
// The header, every voice frame and the text come back; with noise, the header and nearly every frame
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../../core/air/air_softmodem.h"
#include "../../core/air/air_framer.h"
#include "../../core/air/air_syms.h"
#include "../../core/dstar/dstar_call.h"

static int fails;
#define CHECK(c, ...) do { if (!(c)) { fails++; printf("FAIL %s:%d: ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)

static uint32_t rng_state = 0xD57A12;
static uint32_t rng(void)
{
	rng_state ^= rng_state << 13;
	rng_state ^= rng_state >> 17;
	rng_state ^= rng_state << 5;
	return rng_state;
}

static bool t_start(void) { return true; }
static uint16_t t_write(const int16_t *b, uint16_t n) { (void)b; return n; }
static void t_stop(void) { }

#define CPK	4000		// counts per kHz of deviation
#define RATE	24000
#define SPS	(RATE / 4800)
#define NVOICE	100

static uint8_t air[40000];
static uint32_t air_n;
static int16_t wave[(40000 + 300) * SPS];
static uint32_t wave_n;
static uint8_t voice[NVOICE][DSTAR_VOICE_BYTES];

static struct {
	int starts, ends;
	char my[9], text[21];
	uint32_t n, good;
} got;

static void on_start(const dstar_call_t *c, void *ctx)
{
	(void)ctx;
	got.starts++;
	if (c->have_header)
		dstar_field_get(c->hdr.my, 8, got.my);
}
static void on_update(const dstar_call_t *c, void *ctx)
{
	(void)ctx;
	strcpy(got.text, c->text);
}
static void on_voice(const uint8_t v[DSTAR_VOICE_BYTES], void *ctx)
{
	(void)ctx;
	if (got.n < NVOICE && !memcmp(v, voice[got.n], DSTAR_VOICE_BYTES))
		got.good++;
	got.n++;
}
static void on_end(void *ctx)
{
	(void)ctx;
	got.ends++;
}
static const dstar_call_sink_t sink = { on_start, on_update, on_voice, on_end };

static void build(void)
{
	static dstar_call_tx_t t;
	dstar_header_t h;
	uint8_t silence[DSTAR_VOICE_BYTES] = { 0x9E, 0x8D, 0x32, 0x88, 0x26, 0x1A, 0x3F, 0x61, 0xE8 };

	memset(&h, 0, sizeof h);
	dstar_field_set(h.rpt2, 8, "DIRECT");
	dstar_field_set(h.rpt1, 8, "DIRECT");
	dstar_field_set(h.ur, 8, "CQCQCQ");
	dstar_field_set(h.my, 8, "N0CALL");
	dstar_field_set(h.sfx, 4, "RFDN");
	for (int i = 0; i < NVOICE; i++)
		for (int k = 0; k < DSTAR_VOICE_BYTES; k++)
			voice[i][k] = (uint8_t)rng();
	air_n = 0;
	dstar_call_tx_begin(&t, &h, "Soft modem test");
	int nv = 0;
	bool ended = false;
	while (!dstar_call_tx_done(&t)) {
		uint16_t first, n = dstar_call_tx_ready(&t, &first);
		if (n) {
			for (uint16_t i = 0; i < n; i++)
				air[air_n++] = air_sym_get(dstar_call_tx_syms(&t), (uint16_t)(first + i));
			dstar_call_tx_sent(&t, n);
		} else if (nv < NVOICE) {
			dstar_call_tx_voice(&t, voice[nv++]);
		} else if (!ended) {
			dstar_call_tx_end(&t, silence);
			ended = true;
		}
	}
}

static void send(void)
{
	static air_softmodem_tx_t m;
	hal_baseband_t bb;

	memset(&bb, 0, sizeof bb);
	bb.tx_rate_hz = RATE;
	bb.tx_hi_hz = 3000;
	bb.tx_counts_per_khz = CPK;
	bb.tx_start = t_start;
	bb.tx_write = t_write;
	bb.tx_stop = t_stop;
	CHECK(air_softmodem_tx_fit(&dstar_air_mode.profile, &bb) == AIR_FIT_TX, "the transmitter takes GMSK at 24 kHz");
	wave_n = 0;
	CHECK(air_softmodem_tx_open(&m, &dstar_air_mode.profile, &bb), "transmitter open");
	for (uint32_t k = 0; k < air_n; k++)
		wave_n += air_softmodem_tx_sym(&m, air[k], wave + wave_n);
	for (uint8_t k = 0; k < air_softmodem_tx_tail(&m); k++)
		wave_n += air_softmodem_tx_sym(&m, AIR_SOFTMODEM_TX_NONE, wave + wave_n);
	// the deviation: the outer level is 1.2 kHz
	int32_t peak = 0;
	for (uint32_t i = 0; i < wave_n; i++)
		peak = abs(wave[i]) > peak ? abs(wave[i]) : peak;
	CHECK(peak > CPK * 1.0 && peak < CPK * 1.5, "peak deviation %.2f kHz", peak / (double)CPK);
}

static air_framer_t framer;
static void on_chunk(const air_chunk_t *c, void *ctx)
{
	(void)ctx;
	air_framer_rx(&framer, c);
}

static void receive(double sigma)
{
	static air_softmodem_t m;
	static uint8_t fbuf[(DSTAR_UNIT_SYMS + 3) / 4];
	static int8_t fsoft[DSTAR_UNIT_SYMS];
	static dstar_call_rx_t c;
	static int16_t buf[256];

	memset(&got, 0, sizeof got);
	dstar_call_rx_init(&c, &sink, NULL);
	air_framer_init(&framer, &dstar_air_mode, &c, fbuf, fsoft, DSTAR_UNIT_SYMS);
	CHECK(air_softmodem_rx_open(&m, &dstar_air_mode.profile, RATE, CPK, 0, on_chunk, NULL), "receiver open");
	memset(wave + wave_n, 0, 300 * SPS * sizeof wave[0]);
	uint32_t total = wave_n + 300 * SPS;
	for (uint32_t from = 0; from < total; from += 256) {
		uint16_t n = (uint16_t)(total - from < 256 ? total - from : 256);

		for (uint16_t i = 0; i < n; i++) {
			double u = (rng() % 1000000 + 1) / 1000001.0, v = (rng() % 1000000) / 1000000.0;
			double x = wave[from + i] + sigma * sqrt(-2 * log(u)) * cos(2 * M_PI * v);
			buf[i] = (int16_t)lround(x > 32767 ? 32767 : x < -32768 ? -32768 : x);
		}
		air_softmodem_rx(&m, buf, n, (uint32_t)((uint64_t)from * 1000000 / RATE));
	}
}

int main(void)
{
	build();
	send();
	receive(0);
	CHECK(got.starts == 1 && !strcmp(got.my, "N0CALL"), "clean: the call from its header (%d, %s)", got.starts, got.my);
	CHECK(got.good == NVOICE, "clean: %u of %d voice frames exact", got.good, NVOICE);
	CHECK(!strcmp(got.text, "Soft modem test"), "clean: text '%s'", got.text);
	CHECK(got.ends == 1, "clean: ended");
	// Noise at a third of the deviation: still the header and nearly every frame
	receive(CPK * 0.3);
	CHECK(got.starts == 1 && !strcmp(got.my, "N0CALL"), "noisy: the call (%d, %s)", got.starts, got.my);
	CHECK(got.good >= NVOICE * 9 / 10, "noisy: %u of %d voice frames exact", got.good, NVOICE);
	printf("noisy: %u of %d frames exact\n", got.good, NVOICE);
	if (fails) {
		printf("dstarModemTest: %d failures\n", fails);
		return 1;
	}
	printf("dstarModemTest: ok\n");
	return 0;
}
