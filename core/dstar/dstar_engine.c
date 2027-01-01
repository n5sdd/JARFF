// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR voice on a channel (dstar_engine.h), on the shared voice engine (air_voice.h)
#include "dstar_engine.h"

#include <stddef.h>
#include <string.h>

_Static_assert(DSTAR_VOICE_BYTES <= AIR_VOICE_FRAME_MAX, "a voice frame fits air_voice's");

uint32_t dstar_engine_fit(const hal_air_t *air)
{
	return air_session_fit(air, &dstar_air_mode);
}

// ── Receive (provider's task) ──
// The squelch: every call, or only those to all (CQCQCQ, or no header yet) and to our call sign
static bool wanted(const dstar_engine_t *e, const dstar_call_t *c)
{
	char ur[DSTAR_CALL_LEN + 1];

	if (!e->cfg.rx_mine_only || !c->have_header)
		return true;
	dstar_field_get(c->hdr.ur, DSTAR_CALL_LEN, ur);
	return !strcmp(ur, "CQCQCQ") || !strcmp(ur, e->cfg.my);
}

static void notify(dstar_engine_t *e, const dstar_call_t *c, air_voice_event_t ev)
{
	if (ev == AIR_VOICE_START && e->hooks.rx_start)
		e->hooks.rx_start(c, e->ctx);
	else if (ev == AIR_VOICE_UPDATE && e->hooks.rx_update)
		e->hooks.rx_update(c, e->ctx);
	else if (ev == AIR_VOICE_END && e->hooks.rx_end)
		e->hooks.rx_end(e->ctx);
}

static void rx_fields(dstar_engine_t *e, const dstar_call_t *c, bool start)
{
	notify(e, c, air_voice_rx_fields(&e->av, c, start, wanted(e, c), &e->heard, sizeof e->heard));
}

static void on_start(const dstar_call_t *c, void *ctx) { rx_fields(ctx, c, true); }
static void on_update(const dstar_call_t *c, void *ctx) { rx_fields(ctx, c, false); }

static void on_voice(const uint8_t v[DSTAR_VOICE_BYTES], void *ctx)
{
	dstar_engine_t *e = ctx;

	if (air_voice_recheck_due(&e->av))
		rx_fields(e, &e->rx.call, false);
	if (air_voice_rx_voice(&e->av) && e->hooks.rx_voice)
		e->hooks.rx_voice(v, e->ctx);
}

static void on_end(void *ctx)
{
	dstar_engine_t *e = ctx;

	notify(e, NULL, air_voice_rx_end(&e->av));
}

static const dstar_call_sink_t sink = { on_start, on_update, on_voice, on_end };

// ── Transmit: the call layer behind air_voice's tx_fill ──
static uint16_t t_ready(void *t, uint16_t *first) { return dstar_call_tx_ready(t, first); }
static const uint8_t *t_syms(void *t) { return dstar_call_tx_syms(t); }
static void t_sent(void *t, uint16_t n) { dstar_call_tx_sent(t, n); }
static bool t_done(void *t) { return dstar_call_tx_done(t); }
static bool t_voice(void *t, const uint8_t *v) { return dstar_call_tx_voice(t, v); }
static void t_end(void *t, const uint8_t *silence) { dstar_call_tx_end(t, silence); }

static int8_t t_next(void *eng, uint8_t v[AIR_VOICE_FRAME_MAX])
{
	dstar_engine_t *e = eng;

	if (!e->hooks.tx_voice)
		return -1;
	return e->hooks.tx_voice(v, e->ctx) ? 1 : 0;
}
static const uint8_t *t_silence(void *eng) { return ((dstar_engine_t *)eng)->cfg.silence; }

_Static_assert(offsetof(dstar_engine_t, av) == 0, "air_voice_t first: tx_fill reaches the engine from it");
static const air_voice_tx_ops_t tx_ops = {
	offsetof(dstar_engine_t, tx), t_ready, t_syms, t_sent, t_done, t_voice, t_end, t_next, t_silence,
};

bool dstar_engine_begin(dstar_engine_t *e, const hal_air_t *air, const dstar_engine_cfg_t *cfg,
			const dstar_engine_hooks_t *hooks, void *ctx)
{
	memset(e, 0, sizeof *e);
	e->cfg = *cfg;
	e->hooks = *hooks;
	e->ctx = ctx;
	dstar_call_rx_init(&e->rx, &sink, e);
	return air_voice_open(&e->av, air, &dstar_air_mode, &e->rx, e->frame, e->soft, DSTAR_UNIT_SYMS, &tx_ops);
}

void dstar_engine_end(dstar_engine_t *e) { air_voice_close(&e->av); }
void dstar_engine_retuned(dstar_engine_t *e) { air_voice_retuned(&e->av); }

void dstar_engine_set(dstar_engine_t *e, const dstar_engine_cfg_t *cfg)
{
	e->cfg = *cfg;
	air_voice_recheck(&e->av);
}

bool dstar_engine_tx_prepare(dstar_engine_t *e)
{
	const dstar_engine_cfg_t *cfg = &e->cfg;

	if (cfg->tx_inhibit || !cfg->my[0])
		return false;			// D-STAR sends the caller's call sign in every header
	if (!air_voice_tx_can(&e->av, true))
		return false;
	if (air_voice_tx_begin(&e->av)) {
		dstar_header_t h;
		bool direct = !cfg->rpt1[0] || !strcmp(cfg->rpt1, "DIRECT");

		memset(&h, 0, sizeof h);
		h.flags[0] = direct ? 0 : DSTAR_FLAG_REPEATER;
		dstar_field_set(h.rpt1, DSTAR_CALL_LEN, direct ? "DIRECT" : cfg->rpt1);
		dstar_field_set(h.rpt2, DSTAR_CALL_LEN, direct ? "DIRECT" : cfg->rpt2);
		dstar_field_set(h.ur, DSTAR_CALL_LEN, cfg->ur[0] ? cfg->ur : "CQCQCQ");
		dstar_field_set(h.my, DSTAR_CALL_LEN, cfg->my);
		dstar_field_set(h.sfx, DSTAR_SUFFIX_LEN, cfg->sfx);
		dstar_call_tx_begin(&e->tx, &h, cfg->text);
	}
	return air_voice_tx_prime(&e->av);
}

bool dstar_engine_tx_go(dstar_engine_t *e) { return air_voice_tx_go(&e->av); }
void dstar_engine_tx_stop(dstar_engine_t *e) { air_voice_tx_stop(&e->av); }
void dstar_engine_tx_abort(dstar_engine_t *e) { air_voice_tx_abort(&e->av); }
air_tx_state_t dstar_engine_tx_state(const dstar_engine_t *e) { return air_voice_tx_state(&e->av); }
void dstar_engine_tx_clear(dstar_engine_t *e) { air_voice_tx_clear(&e->av); }
bool dstar_engine_tx_failed(const dstar_engine_t *e) { return air_voice_tx_failed(&e->av); }

void dstar_engine_view(const dstar_engine_t *e, dstar_engine_view_t *out)
{
	air_voice_view_t v;

	air_voice_view(&e->av, &v, &e->heard, &out->rx, sizeof out->rx);
	out->rx_active = v.rx_active;
	out->rx_played = v.rx_played;
	out->tx = v.tx;
	out->rx_calls = v.rx_calls;
	out->tx_calls = v.tx_calls;
	out->tx_filler = v.tx_filler;
}
