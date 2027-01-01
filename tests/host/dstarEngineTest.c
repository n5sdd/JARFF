// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors; Stephen Davidson (N5SDD a RadioFoundry Fork)
// The D-STAR engine (core/dstar/dstar_engine.c) and the air interface session under it, as nxdnEngineTest has NXDN's:
// two engines on two made-up providers whose transmit queues feed each other's receivers. A call from one is heard by
// the other with its header and its voice in order; an encoder that stalls is covered with silence; the squelch on
// UR; no transmission without a call sign; an abort
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "dstar/dstar_engine.h"
#include "air/air_syms.h"

static int failures, checks;
#define CHECK(c, ...) do { checks++; if (!(c)) { failures++; printf("FAIL %s:%d: ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)
static uint32_t rng_state = 0xD57A;
static uint32_t rng(void)
{
	rng_state ^= rng_state << 13;
	rng_state ^= rng_state >> 17;
	rng_state ^= rng_state << 5;
	return rng_state;
}

// ── Two providers, each other's far end. A chunk is 30 ms of symbols at the session's rate ──
#define CHUNK_MAX	144
#define DEPTH		4
typedef struct {
	air_event_cb_t cb;
	void *ctx;
	bool open, on, begun_ev;
	uint16_t chunk;
	air_tx_chunk_t q[DEPTH];
	uint8_t qn;
	uint32_t underruns, sent_syms, now_us;
	bool keyed;
	uint32_t keyed_violations;
} prov_t;
static prov_t prov[2];

static void ev(prov_t *p, uint8_t kind, const air_chunk_t *c)
{
	air_event_t e = { .kind = kind, .t_us = p->now_us, .chunk = c };

	if (p->cb)
		p->cb(&e, p->ctx);
}

static void deliver(prov_t *to, const uint8_t *syms, uint16_t n)
{
	int8_t soft[CHUNK_MAX];
	air_chunk_t c = { .t_us = to->now_us, .nsyms = n, .sync_at = -1, .hard = syms, .soft = soft };

	for (uint16_t i = 0; i < n; i++)
		soft[i] = (int8_t)(32 * air_sym_level(air_sym_get(syms, i)));
	if (to->open && !to->on)
		ev(to, AIR_EV_RX, &c);
}

static void step(uint8_t i)
{
	prov_t *p = &prov[i], *far = &prov[i ^ 1];

	p->now_us += 30000;
	if (!p->on) {
		if (!far->on) {
			uint8_t noise[CHUNK_MAX / 4];

			for (uint8_t k = 0; k < sizeof(noise); k++)
				noise[k] = (uint8_t)rng();
			deliver(p, noise, p->chunk);
		}
		return;
	}
	if (!p->keyed)
		p->keyed_violations++;
	if (!p->begun_ev) {
		p->begun_ev = true;
		ev(p, AIR_EV_TX_STARTED, NULL);
	}
	if (!p->qn) {
		uint8_t idle[CHUNK_MAX / 4];

		memset(idle, 0x77, sizeof(idle));
		p->underruns++;
		deliver(far, idle, p->chunk);
		ev(p, AIR_EV_TX_UNDERRUN, NULL);
		return;
	}
	air_tx_chunk_t c = p->q[0];

	memmove(p->q, p->q + 1, (size_t)(--p->qn) * sizeof(c));
	p->sent_syms += c.nsyms;
	deliver(far, c.syms, c.nsyms);
	if (c.flags & AIR_TX_LAST) {
		p->on = false;
		ev(p, AIR_EV_TX_DONE, NULL);
	} else {
		ev(p, AIR_EV_TX_SPACE, NULL);
	}
}

// The board's answer: GMSK at 4800 symbols/s
static uint32_t p_fit(const air_profile_t *pr)
{
	return pr->sym_rate == 4800 && pr->levels == 2 && pr->shape == AIR_SHAPE_GAUSS ? AIR_FIT_RX | AIR_FIT_TX | AIR_FIT_SOFT : 0;
}
static bool p_open(uint8_t i, const air_profile_t *pr, air_event_cb_t cb, void *ctx)
{
	memset(&prov[i], 0, sizeof(prov[i]));
	prov[i].cb = cb;
	prov[i].ctx = ctx;
	prov[i].open = true;
	prov[i].chunk = (uint16_t)(pr->sym_rate * 3 / 100);
	return true;
}
static void p_close(uint8_t i) { prov[i].open = prov[i].on = false; prov[i].cb = NULL; }
static bool p_begin(uint8_t i) { if (!prov[i].qn) return false; prov[i].on = true; prov[i].begun_ev = false; return true; }
static bool p_queue(uint8_t i, const air_tx_chunk_t *c)
{
	if (prov[i].qn == DEPTH)
		return false;
	prov[i].q[prov[i].qn++] = *c;
	return true;
}
static void p_end(uint8_t i) { if (prov[i].qn) prov[i].q[prov[i].qn - 1].flags |= AIR_TX_LAST; }
static void p_abort(uint8_t i) { prov[i].qn = 0; prov[i].on = false; ev(&prov[i], AIR_EV_TX_DONE, NULL); }

#define PROVIDER(i) \
	static bool open##i(const air_profile_t *pr, air_event_cb_t cb, void *ctx) { return p_open(i, pr, cb, ctx); } \
	static void close##i(void) { p_close(i); } \
	static void restart##i(void) { } \
	static bool begin##i(void) { return p_begin(i); } \
	static bool queue##i(const air_tx_chunk_t *c) { return p_queue(i, c); } \
	static uint8_t space##i(void) { return (uint8_t)(DEPTH - prov[i].qn); } \
	static void end##i(void) { p_end(i); } \
	static void abort##i(void) { p_abort(i); } \
	static uint32_t now##i(void) { return prov[i].now_us; } \
	static hal_air_t air##i = { p_fit, open##i, close##i, restart##i, begin##i, queue##i, space##i, end##i, abort##i, \
				    now##i, NULL, NULL, NULL, NULL, 72, DEPTH, 60, 100 };
PROVIDER(0)
PROVIDER(1)

// ── The two radios ──
static const uint8_t silence[DSTAR_VOICE_BYTES] = { 0x9E, 0x8D, 0x32, 0x88, 0x26, 0x1A, 0x3F, 0x61, 0xE8 };
#define VMAX	300
typedef struct {
	dstar_engine_t e;
	uint8_t starts, updates, ends;
	dstar_call_t call;
	uint8_t voice[VMAX][DSTAR_VOICE_BYTES];
	uint16_t nvoice;
	uint8_t enc[VMAX][DSTAR_VOICE_BYTES];
	uint16_t enc_made, enc_taken;
} radio_t;
static radio_t r[2];
static void h_start(const dstar_call_t *c, void *ctx) { radio_t *x = ctx; x->starts++; x->call = *c; }
static void h_update(const dstar_call_t *c, void *ctx) { radio_t *x = ctx; x->updates++; x->call = *c; }
static void h_end(void *ctx) { radio_t *x = ctx; x->ends++; }
static void h_voice(const uint8_t v[DSTAR_VOICE_BYTES], void *ctx)
{
	radio_t *x = ctx;
	if (x->nvoice < VMAX)
		memcpy(x->voice[x->nvoice++], v, DSTAR_VOICE_BYTES);
}
static bool h_tx_voice(uint8_t v[DSTAR_VOICE_BYTES], void *ctx)
{
	radio_t *x = ctx;
	if (x->enc_taken == x->enc_made)
		return false;
	memcpy(v, x->enc[x->enc_taken++], DSTAR_VOICE_BYTES);
	return true;
}
static const dstar_engine_hooks_t hooks = { h_start, h_update, h_voice, h_end, h_tx_voice };

static void encode(radio_t *x, uint8_t n)
{
	while (n-- && x->enc_made < VMAX) {
		for (uint8_t k = 0; k < DSTAR_VOICE_BYTES; k++)
			x->enc[x->enc_made][k] = (uint8_t)rng();
		x->enc_made++;
	}
}
static bool begin(uint8_t i, const dstar_engine_cfg_t *cfg)
{
	hal_air_t *air = i ? &air1 : &air0;
	memset(&r[i], 0, sizeof(r[i]));
	air->tx_chunk_syms = 144;
	return dstar_engine_begin(&r[i].e, air, cfg, &hooks, &r[i]);
}
static void steps(uint16_t n)
{
	while (n--) {
		step(0);
		step(1);
	}
}
// Radio 0 transmits n_key chunk periods (30 ms: 3 frames every 2 periods, none from stall_from to stall_to), lets go
static void over(uint16_t n_key, uint16_t stall_from, uint16_t stall_to)
{
	CHECK(dstar_engine_tx_prepare(&r[0].e), "the preamble and header are queued");
	prov[0].keyed = true;
	CHECK(dstar_engine_tx_go(&r[0].e), "go");
	for (uint16_t n = 0; n < 1200; n++) {
		if (n == n_key)
			dstar_engine_tx_stop(&r[0].e);
		if (n < n_key && !(n >= stall_from && n < stall_to))
			encode(&r[0], (uint8_t)(1 + (n & 1)));
		steps(1);
		if (dstar_engine_tx_state(&r[0].e) == AIR_TX_DONE) {
			prov[0].keyed = false;
			dstar_engine_tx_clear(&r[0].e);
			break;
		}
	}
	steps(40);
}
static uint16_t check_order(const radio_t *rx, const radio_t *tx)
{
	uint16_t bad = 0, k = 0;
	for (uint16_t i = 0; i < rx->nvoice; i++) {
		if (!memcmp(rx->voice[i], silence, DSTAR_VOICE_BYTES))
			continue;
		if (k >= tx->enc_made || memcmp(rx->voice[i], tx->enc[k++], DSTAR_VOICE_BYTES))
			bad++;
	}
	return bad + (uint16_t)(tx->enc_taken - k);
}
static dstar_engine_cfg_t cfg_of(const char *my)
{
	dstar_engine_cfg_t c;
	memset(&c, 0, sizeof c);
	strcpy(c.my, my);
	strcpy(c.sfx, "RFDN");
	strcpy(c.ur, "CQCQCQ");
	strcpy(c.text, "Engine test");
	c.silence = silence;
	return c;
}

int main(void)
{
	dstar_engine_cfg_t a = cfg_of("N0CALL"), b = cfg_of("W1XYZ");

	// A call
	CHECK(begin(0, &a) && begin(1, &b), "both begin");
	steps(10);
	over(100, 0, 0);
	char my[9];
	dstar_field_get(r[1].call.hdr.my, 8, my);
	CHECK(r[1].starts == 1 && r[1].ends == 1, "heard one call: %u %u", r[1].starts, r[1].ends);
	CHECK(!strcmp(my, "N0CALL"), "MY %s", my);
	CHECK(r[1].nvoice >= r[0].enc_taken && check_order(&r[1], &r[0]) == 0, "voice in order: %u heard, %u sent", r[1].nvoice, r[0].enc_taken);
	CHECK(!strcmp(r[1].call.text, "Engine test"), "text: %s", r[1].call.text);
	CHECK(prov[0].underruns == 0, "the air never ran dry (%u)", prov[0].underruns);
	dstar_engine_view_t v;
	dstar_engine_view(&r[1].e, &v);
	CHECK(v.rx_calls == 1 && !v.rx_active, "the view: %u calls", v.rx_calls);
	dstar_engine_end(&r[0].e);
	dstar_engine_end(&r[1].e);

	// The encoder stalls for 300 ms: silence covers it, the air never runs dry
	begin(0, &a);
	begin(1, &b);
	steps(10);
	over(100, 30, 40);
	dstar_engine_view(&r[0].e, &v);
	CHECK(v.tx_filler > 0 && prov[0].underruns == 0, "filler %u, underruns %u", v.tx_filler, prov[0].underruns);
	CHECK(check_order(&r[1], &r[0]) == 0, "voice still in order");
	dstar_engine_end(&r[0].e);
	dstar_engine_end(&r[1].e);

	// The squelch: a call to another call sign isn't played when only ours and CQ are; one to us is
	b.rx_mine_only = true;
	strcpy(a.ur, "K9OTHER");
	begin(0, &a);
	begin(1, &b);
	steps(10);
	over(60, 0, 0);
	CHECK(r[1].nvoice == 0, "a call to another isn't played (%u)", r[1].nvoice);
	dstar_engine_end(&r[0].e);
	dstar_engine_end(&r[1].e);
	strcpy(a.ur, "W1XYZ");
	begin(0, &a);
	begin(1, &b);
	steps(10);
	over(60, 0, 0);
	CHECK(r[1].nvoice > 30, "a call to us is (%u)", r[1].nvoice);
	dstar_engine_end(&r[0].e);
	dstar_engine_end(&r[1].e);

	// No call sign: no transmission
	dstar_engine_cfg_t none = cfg_of("");
	begin(0, &none);
	CHECK(!dstar_engine_tx_prepare(&r[0].e), "no call sign, no transmit");
	dstar_engine_end(&r[0].e);

	printf("dstarEngineTest: %d checks, %d failures\n", checks, failures);
	return failures ? 1 : 0;
}
