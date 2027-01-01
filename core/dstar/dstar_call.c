// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR's call layer (dstar_call.h, docs/spec/dstar.md 6)
#include "dstar_call.h"

#include <string.h>

#include "../air/air_syms.h"
#include "../../hal/hal_radio.h"

#define END_ERRS_MAX	4	// bits of the 48-bit end pattern that may be wrong

enum { TX_PRE, TX_HDR, TX_VOICE, TX_END, TX_DONE };

// A received symbol as a soft bit: positive a 1 (the positive deviation)
static int8_t soft_bit(const air_frame_t *f, uint16_t i)
{
	if (f->soft) {
		int v = f->soft[i];
		return (int8_t)(v > 127 ? 127 : v < -127 ? -127 : v);
	}
	return (air_sym_get(f->hard, i) & 2u) ? -64 : 64;
}

// The unit's bits from symbol `from`, n of them, into bytes least significant first
static void bits_of(const air_frame_t *f, uint16_t from, uint16_t n, uint8_t *out)
{
	memset(out, 0, (n + 7u) / 8u);
	for (uint16_t i = 0; i < n; i++)
		if (soft_bit(f, (uint16_t)(from + i)) > 0)
			out[i >> 3] |= (uint8_t)(1u << (i & 7u));
}

static int popcount8(uint8_t x)
{
	int n = 0;

	for (; x; x &= (uint8_t)(x - 1u))
		n++;
	return n;
}

static void call_end(dstar_call_rx_t *c)
{
	if (!c->active)
		return;
	c->active = false;
	if (c->sink->end)
		c->sink->end(c->ctx);
}

static void call_start(dstar_call_rx_t *c, bool late)
{
	call_end(c);
	memset(&c->call, 0, sizeof c->call);
	c->call.late = late;
	dstar_slow_rx_reset(&c->slow);
	c->active = true;
	c->stats.calls++;
	if (late)
		c->stats.late++;
}

static void voice_in(dstar_call_rx_t *c, const uint8_t v[DSTAR_VOICE_BYTES])
{
	c->call.frames++;
	c->stats.frames++;
	if (c->sink->voice)
		c->sink->voice(v, c->ctx);
}

static void slow_in(dstar_call_rx_t *c, uint8_t sf, const uint8_t s[DSTAR_SLOW_BYTES])
{
	if (sf == 0) {
		dstar_slow_rx_put(&c->slow, 0, s);
		return;
	}
	int got = dstar_slow_rx_put(&c->slow, sf, s);

	if (!got)
		return;
	if ((got & DSTAR_SLOW_GOT_HEADER) && !c->call.have_header) {
		uint8_t b[DSTAR_HEADER_BYTES];

		dstar_slow_rx_header(&c->slow, b);
		dstar_header_unpack(b, &c->call.hdr);
		c->call.have_header = true;
	} else if (!(got & DSTAR_SLOW_GOT_TEXT)) {
		return;
	}
	if (got & DSTAR_SLOW_GOT_TEXT)
		dstar_slow_rx_text(&c->slow, c->call.text);
	if (c->sink->update)
		c->sink->update(&c->call, c->ctx);
}

// The unit's length: a header's, or a superframe. Out of a call, a superframe the framer counted on from the last
// is taken only when that one opened with a data sync (the next confirms it); else search on
static uint16_t rx_head(const air_frame_t *f, void *ctx)
{
	dstar_call_rx_t *c = ctx;
	bool synced = !(f->flags & AIR_FRAME_NO_SYNC);

	c->head = synced && f->sync_id == DSTAR_SYNC_HEADER;
	if (c->head)
		return DSTAR_HEAD_UNIT_SYMS;
	if (!synced && !c->active && !c->pend)
		return 0;
	return DSTAR_SF_SYMS;
}

static void rx_header_unit(dstar_call_rx_t *c, const air_frame_t *f)
{
	// The pieces: unit symbol 0 is the sync's last; the header's 660, then voice frame 0's 72
	for (uint16_t i = 0; i < f->nsyms; i++) {
		uint16_t u = (uint16_t)(f->offset + i);

		if (u >= 1 && u <= DSTAR_HEADER_BITS)
			c->hsoft[u - 1] = soft_bit(f, i);
		else if (u > DSTAR_HEADER_BITS && u < DSTAR_HEAD_UNIT_SYMS) {
			uint16_t b = (uint16_t)(u - 1 - DSTAR_HEADER_BITS);

			if (b == 0)
				memset(c->v0, 0, sizeof c->v0);
			if (soft_bit(f, i) > 0)
				c->v0[b >> 3] |= (uint8_t)(1u << (b & 7u));
		}
	}
	if (f->flags & AIR_FRAME_MORE)
		return;
	uint8_t b[DSTAR_HEADER_BYTES];
	int errs = dstar_header_decode(c->hsoft, b);

	if (errs < 0) {
		c->stats.header_fail++;		// a chance match, or too weak: a data sync may still bring the call
		return;
	}
	call_start(c, false);
	dstar_header_unpack(b, &c->call.hdr);
	c->call.have_header = true;
	c->call.hdr_errs = (uint16_t)errs;
	c->stats.headers++;
	if (c->sink->start)
		c->sink->start(&c->call, c->ctx);
	voice_in(c, c->v0);		// the next unit, a superframe, opens with frame 0's slow data: the data sync
}

static void rx_frame(const air_frame_t *f, void *ctx)
{
	dstar_call_rx_t *c = ctx;

	if (c->head) {
		rx_header_unit(c, f);
		return;
	}
	if (f->offset % DSTAR_UNIT_SYMS || f->nsyms < DSTAR_UNIT_SYMS)
		return;				// a superframe comes in whole pieces of 96
	uint8_t sf = (uint8_t)(f->offset / DSTAR_UNIT_SYMS);
	uint8_t slow[DSTAR_SLOW_BYTES], v[DSTAR_VOICE_BYTES];
	bool synced = sf == 0 && !(f->flags & AIR_FRAME_NO_SYNC) && f->sync_id == DSTAR_SYNC_DATA;

	bits_of(f, 0, 24, slow);
	bits_of(f, 24, DSTAR_VOICE_BITS, v);
	if (sf == 0 && !c->active) {
		// Late entry: two superframes in a row that open with the data sync start the call
		bool confirm = synced && c->pend;

		c->pend = synced;
		if (!confirm)
			return;
		c->pend = false;
		call_start(c, true);
		if (c->sink->start)
			c->sink->start(&c->call, c->ctx);
	}
	if (!c->active)
		return;
	// The end: after the last frame's slow data, 48 bits where the next voice frame would be
	int e = 0;
	for (int i = 0; i < 6; i++)
		e += popcount8((uint8_t)(v[i] ^ dstar_end_pattern[i]));
	if (e <= END_ERRS_MAX) {
		slow_in(c, sf, slow);		// the last frame's slow data
		c->stats.ends++;
		call_end(c);
		return;
	}
	slow_in(c, sf, slow);		// frame 0's is the sync, which resets the block pairing
	// This piece's voice bits are the next frame's
	voice_in(c, v);
}

static void rx_lost(void *ctx)
{
	dstar_call_rx_t *c = ctx;

	if (c->active)
		c->stats.lost++;
	call_end(c);
	c->pend = false;
}

const air_mode_t dstar_air_mode = {
	.name = "D-STAR",
	.profile = {
		.sym_rate = 4800,
		.levels = 2,
		.shape = AIR_SHAPE_GAUSS,	// GMSK, BT 0.5
		.shape_param = 50,
		.dev_outer_hz = 1200,		// modulation index 0.5 at 4800 bit/s
		.timing = AIR_TIMING_CONTINUOUS,
		.bw = RADIO_BW_12K5,		// the narrowest the radios have; the channel is 6.25 kHz
		.sync_every_syms = DSTAR_SF_SYMS,
		.sync_any_syms = 0,
		.idle = 0x77,			// 1 0 1 0
		.nsyncs = 2,
		.sync = {
			// the data sync (55 2D 16), frame 0's slow data, opening a unit
			{ .id = DSTAR_SYNC_DATA, .nsyms = 24, .max_errs = 2, .frame_at = 0,
			  .syms = { 0x77, 0x77, 0x75, 0xDF, 0xD7, 0x7F } },
			// the preamble's last 4 bits and the frame sync: the header's unit starts at its last symbol
			{ .id = DSTAR_SYNC_HEADER, .nsyms = 24, .max_errs = 2, .flags = AIR_SYNC_START_ONLY, .frame_at = 23,
			  .syms = { 0xDD, 0xDD, 0xD5, 0xD7, 0xDD, 0xFF } },
		},
	},
	.frame_syms = DSTAR_SF_SYMS,
	.head_syms = 1,
	.lost_frames = 2,			// superframes without their data sync
	.head = rx_head,
	.rx_frame = rx_frame,
	.rx_lost = rx_lost,
};

void dstar_call_rx_init(dstar_call_rx_t *c, const dstar_call_sink_t *sink, void *ctx)
{
	memset(c, 0, sizeof *c);
	c->sink = sink;
	c->ctx = ctx;
	dstar_slow_rx_reset(&c->slow);
}

// ── Transmit ──
static void put_bits(dstar_call_tx_t *t, const uint8_t *b, uint16_t n)
{
	for (uint16_t i = 0; i < n; i++) {
		uint8_t bit = (uint8_t)((b[i >> 3] >> (i & 7u)) & 1u);

		air_sym_put(t->syms, t->nsyms++, bit ? 1u : 3u);
	}
}

static void tx_state(dstar_call_tx_t *t, uint8_t state)
{
	static const uint8_t pre[2] = { 0xAA, 0xAA };	// 0101 0101 ...

	t->state = state;
	t->nsyms = t->ready = t->sent = 0;
	switch (state) {
	case TX_PRE: {
		uint16_t n = t->pre_left < DSTAR_TX_BUF_SYMS ? t->pre_left : (uint16_t)(DSTAR_TX_BUF_SYMS / 16u * 16u);

		for (uint16_t i = 0; i < n; i += 16)
			put_bits(t, pre, (uint16_t)(n - i < 16 ? n - i : 16));
		t->pre_left = (uint16_t)(t->pre_left - n);
		t->ready = t->nsyms;
		break;
	}
	case TX_HDR: {
		uint8_t air[DSTAR_HEADER_AIR_BYTES];

		put_bits(t, dstar_header_sync, DSTAR_HEADER_SYNC_BITS);
		dstar_header_encode(t->hdr, air);
		put_bits(t, air, DSTAR_HEADER_BITS);
		t->ready = t->nsyms;
		break;
	}
	case TX_VOICE:
		t->ready = 0;		// waits for its voice frame (dstar_call_tx_voice)
		break;
	case TX_END: {
		static const uint8_t tail[3] = { 0xAA, 0xAA, 0xAA };

		put_bits(t, dstar_end_pattern, 48);
		put_bits(t, tail, 24);
		t->ready = t->nsyms;
		break;
	}
	default:
		break;
	}
}

void dstar_call_tx_begin(dstar_call_tx_t *t, const dstar_header_t *h, const char *text)
{
	memset(t, 0, sizeof *t);
	dstar_header_pack(h, t->hdr);
	dstar_slow_tx_init(&t->slow, t->hdr, text);
	t->pre_left = DSTAR_PREAMBLE_BITS;
	tx_state(t, TX_PRE);
}

uint16_t dstar_call_tx_ready(const dstar_call_tx_t *t, uint16_t *first)
{
	*first = t->sent;
	return (uint16_t)(t->ready - t->sent);
}

const uint8_t *dstar_call_tx_syms(const dstar_call_tx_t *t)
{
	return t->syms;
}

void dstar_call_tx_sent(dstar_call_tx_t *t, uint16_t n)
{
	t->sent = (uint16_t)(t->sent + n);
	if (t->sent < t->ready || t->ready == 0 || t->state == TX_DONE)
		return;
	switch (t->state) {
	case TX_PRE:
		tx_state(t, t->pre_left ? TX_PRE : TX_HDR);
		break;
	case TX_HDR:
		t->frame = 0;
		tx_state(t, t->ending ? TX_END : TX_VOICE);
		break;
	case TX_VOICE:
		t->frame = (uint8_t)((t->frame + 1u) % DSTAR_SUPERFRAME);
		tx_state(t, t->ending ? TX_END : TX_VOICE);
		break;
	default:
		tx_state(t, TX_DONE);
		break;
	}
}

bool dstar_call_tx_voice(dstar_call_tx_t *t, const uint8_t v[DSTAR_VOICE_BYTES])
{
	uint8_t slow[DSTAR_SLOW_BYTES];

	if (t->state != TX_VOICE || t->ready)
		return false;
	put_bits(t, v, DSTAR_VOICE_BITS);
	dstar_slow_tx_next(&t->slow, t->frame, slow);
	put_bits(t, slow, 24);
	t->ready = t->nsyms;
	t->voice_frames++;
	return true;
}

void dstar_call_tx_end(dstar_call_tx_t *t, const uint8_t silence[DSTAR_VOICE_BYTES])
{
	t->ending = true;
	if (t->state == TX_VOICE && !t->ready && silence)
		dstar_call_tx_voice(t, silence);	// the frame in hand goes out whole, then the end
	else if (t->state == TX_VOICE && !t->ready)
		tx_state(t, TX_END);
}

bool dstar_call_tx_done(const dstar_call_tx_t *t)
{
	return t->state == TX_DONE;
}
