// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR on a channel, the radio core's side (radio_dstar.h)
#include "config.h"
#if CONFIG_DSTAR	// the whole file
#include <stddef.h>
#include <string.h>
#include "board.h"
#include "hal_time.h"
#include "radio/radio_dstar.h"
#include "radio/radio_bands.h"
#include "dstar/dstar_engine.h"
#include "dstar/dstar_codeplug.h"
#include "codeplug/codeplug_modes.h"
#include "mbe/dstarVoice.h"
#include "mbe/mbe2400.h"

_Static_assert(DSTAR_VOICE_BYTES == MBE2400_BYTES, "one voice frame size");
_Static_assert(RADIO_DSTAR_CALL_LEN == DSTAR_CALL_LEN && RADIO_DSTAR_SFX_LEN == DSTAR_SUFFIX_LEN &&
	       RADIO_DSTAR_TEXT_LEN == DSTAR_TEXT_LEN && DSTAR_CP_CALL == DSTAR_CALL_LEN, "one field size");

#define VOICE_PRIME	3u	// frames queued before a call plays (60 ms)
#define VOICE_TX	8u	// encoded frames held for the engine at most

static dstar_engine_t *eng;	// while running
static dstar_voice_mem_t *vmem;	// the codec's memory while running, NULL: calls show, and don't play
static radio_dstar_stats_t stats;
static dstar_call_stats_t call_base;
static uint32_t base_rx, base_tx, base_fill;
static air_session_stats_t sess_base;

void radio_dstar_init(void)
{
	eng = NULL;
	vmem = NULL;
}

uint32_t radio_dstar_fit(void)
{
	return board.air != NULL ? dstar_engine_fit(board.air) : 0;
}

bool radio_dstar_fits(void)
{
	return (radio_dstar_fit() & (AIR_FIT_RX | AIR_FIT_TX)) != 0;
}

bool radio_dstar_take(channel_t *ch)
{
	if (ch->kind != CODEPLUG_KIND_DSTAR || !radio_dstar_fits() || radio_listen_band(ch->rx_hz))
		return false;
	ch->mode = RADIO_MODE_DSTAR;
	ch->bw = RADIO_BW_12K5;
	return true;
}

void radio_dstar_callsign(char out[RADIO_DSTAR_CALL_LEN + 1])
{
	dstar_radio_t r;

	dstar_radio_load(&r);
	memcpy(out, r.my, sizeof r.my);
}

// A space padded header field, as text: trailing spaces dropped
static void field(char *out, const char *f, uint8_t n)
{
	while (n > 0 && (f[n - 1] == ' ' || f[n - 1] == '\0'))
		n--;
	memcpy(out, f, n);
	out[n] = '\0';
}

// The engine's configuration for channel ch at number (0: the VFO: CQCQCQ, simplex)
static void params(const channel_t *ch, uint16_t number, dstar_engine_cfg_t *c)
{
	dstar_radio_t r;
	dstar_chan_t dc;

	memset(c, 0, sizeof *c);
	c->silence = mbe2400_silence;
	dstar_radio_load(&r);
	memcpy(c->my, r.my, sizeof c->my);
	memcpy(c->sfx, r.sfx, sizeof c->sfx);
	memcpy(c->text, r.text, sizeof c->text);
	if (number != 0 && dstar_chan_load(number, ch, &dc)) {
		memcpy(c->ur, dc.ur[0] ? dc.ur : "CQCQCQ", sizeof c->ur);
		// RPT1 and RPT2 go together: one of them alone is simplex
		if (dc.rpt1[0] && dc.rpt2[0]) {
			memcpy(c->rpt1, dc.rpt1, sizeof c->rpt1);
			memcpy(c->rpt2, dc.rpt2, sizeof c->rpt2);
			dstar_cp_pad_rpt(c->rpt1);
			dstar_cp_pad_rpt(c->rpt2);
		} else {
			memcpy(c->rpt1, "DIRECT", 7);
			memcpy(c->rpt2, "DIRECT", 7);
		}
		c->rx_mine_only = dc.rx_mine_only;
	} else {
		memcpy(c->ur, "CQCQCQ", 7);
		memcpy(c->rpt1, "DIRECT", 7);
		memcpy(c->rpt2, "DIRECT", 7);
	}
	c->tx_inhibit = c->my[0] == '\0';
}

// ── Voice: the engine's frames to and from the codec (provider's task), the stream around it (radio task) ──

static void v_start(const dstar_call_t *c, void *ctx)
{
	(void)c;
	(void)ctx;
	if (vmem != NULL)
		dstarVoiceRxStart();
}

static void v_update(const dstar_call_t *c, void *ctx)
{
	(void)c;
	(void)ctx;
}

static void v_voice(const uint8_t v[DSTAR_VOICE_BYTES], void *ctx)
{
	(void)ctx;
	if (vmem != NULL)
		dstarVoiceRxFrame(v);
}

static void v_end(void *ctx)
{
	(void)ctx;
	if (vmem != NULL)
		dstarVoiceRxEnd();
}

static bool v_tx(uint8_t v[DSTAR_VOICE_BYTES], void *ctx)
{
	(void)ctx;
	return vmem != NULL && dstarVoiceTxNext(v);
}

static const dstar_engine_hooks_t hooks = { v_start, v_update, v_voice, v_end, v_tx };

// The DMR vocoder lends its memory while D-STAR runs (hal_vocoder_t.lend), as for YSF's VW
static dstar_voice_mem_t *voice_mem(void)
{
	size_t len = 0;
	void *m = board.vocoder != NULL && board.vocoder->lend != NULL ? board.vocoder->lend(&len) : NULL;

	return m != NULL && len >= sizeof(dstar_voice_mem_t) && ((uintptr_t)m & 7u) == 0 ? (dstar_voice_mem_t *)m : NULL;
}

bool radio_dstar_begin(const channel_t *ch, uint16_t number)
{
	dstar_engine_cfg_t cfg;

	radio_dstar_end();
	stats.begins++;
	params(ch, number, &cfg);
	eng = radio_air_engine_get(sizeof(dstar_engine_t));
	if (eng == NULL || board.air == NULL || dstar_engine_fit(board.air) == 0) {
		eng = NULL;
		stats.begin_fails++;
		return false;
	}
	vmem = voice_mem();
	if (vmem != NULL)
		dstarVoiceBegin(vmem, VOICE_PRIME, VOICE_TX);
	if (!dstar_engine_begin(eng, board.air, &cfg, &hooks, NULL)) {
		if (vmem != NULL)
			dstarVoiceEnd();
		vmem = NULL;
		eng = NULL;
		stats.begin_fails++;
		return false;
	}
	memset(&call_base, 0, sizeof call_base);
	memset(&sess_base, 0, sizeof sess_base);
	base_rx = base_tx = base_fill = 0;
	return true;
}

void radio_dstar_end(void)
{
	if (eng == NULL)
		return;
	dstar_engine_end(eng);	// the provider calls nothing after its close
	if (vmem != NULL)
		dstarVoiceEnd();
	vmem = NULL;
	eng = NULL;
}

bool radio_dstar_running(void)
{
	return eng != NULL;
}

void radio_dstar_retuned(void)
{
	if (eng != NULL)
		dstar_engine_retuned(eng);
}

void radio_dstar_apply(const channel_t *ch, uint16_t number)
{
	dstar_engine_cfg_t cfg;

	if (eng == NULL || dstar_engine_tx_state(eng) != AIR_TX_IDLE)
		return;
	params(ch, number, &cfg);
	dstar_engine_set(eng, &cfg);
}

static void count(const dstar_engine_view_t *ev)
{
	const dstar_call_stats_t *c = &eng->rx.stats;
	const air_session_stats_t *a = &eng->av.session.stats;

	stats.air.rx_calls += ev->rx_calls - base_rx;
	stats.air.tx_calls += ev->tx_calls - base_tx;
	stats.air.tx_filler += ev->tx_filler - base_fill;
	stats.air.rx_chunks += a->rx_chunks - sess_base.rx_chunks;
	stats.air.tx_underruns += a->tx_underruns - sess_base.tx_underruns;
	stats.air.tx_syms += a->tx_syms - sess_base.tx_syms;
	stats.air.tx_failed += a->tx_failed - sess_base.tx_failed;
	base_rx = ev->rx_calls;
	base_tx = ev->tx_calls;
	base_fill = ev->tx_filler;
	sess_base = *a;
	stats.headers += c->headers - call_base.headers;
	stats.header_bad += c->header_fail - call_base.header_fail;
	stats.late += c->late - call_base.late;
	stats.ends_heard += c->ends - call_base.ends;
	stats.voice += c->frames - call_base.frames;
	call_base = *c;
}

bool radio_dstar_poll(radio_dstar_view_t *v)
{
	dstar_engine_view_t ev;
	radio_dstar_view_t n;

	if (eng == NULL) {
		n = *v;		// the last call heard stays
		n.flags = 0;
		n.tx = AIR_TX_IDLE;
	} else {
		if (vmem != NULL)
			dstarVoicePoll();
		dstar_engine_view(eng, &ev);
		count(&ev);
		memset(&n, 0, sizeof n);
		n.flags = RADIO_DSTAR_ON;
		if (vmem == NULL)
			n.flags |= RADIO_DSTAR_NO_VOICE;
		if (ev.rx_active) {
			n.flags |= RADIO_DSTAR_RX;
			if (ev.rx_played && vmem != NULL)
				n.flags |= RADIO_DSTAR_PLAYED;
			if (ev.rx.late)
				n.flags |= RADIO_DSTAR_LATE;
		}
		if (ev.rx.text[0])
			n.flags |= RADIO_DSTAR_TEXT;
		if (eng->cfg.tx_inhibit)
			n.flags |= RADIO_DSTAR_NO_CALL;
		n.tx = ev.tx;
		if (ev.rx.have_header) {
			field(n.my, ev.rx.hdr.my, DSTAR_CALL_LEN);
			field(n.sfx, ev.rx.hdr.sfx, DSTAR_SUFFIX_LEN);
			field(n.ur, ev.rx.hdr.ur, DSTAR_CALL_LEN);
			field(n.rpt1, ev.rx.hdr.rpt1, DSTAR_CALL_LEN);
			field(n.rpt2, ev.rx.hdr.rpt2, DSTAR_CALL_LEN);
		}
		memcpy(n.text, ev.rx.text, sizeof n.text);
		memcpy(n.tx_ur, eng->cfg.ur, sizeof n.tx_ur);
		n.own = n.my[0] && strcmp(n.my, eng->cfg.my) == 0;
	}
	n.fit = (uint16_t)radio_dstar_fit();
	bool changed = memcmp(&n, v, sizeof n) != 0;
	*v = n;
	return changed;
}

static bool dstar_no_tx(void)
{
	return eng != NULL && (eng->av.session.fit & AIR_FIT_TX) == 0;
}

static bool dstar_tx_prepare(void)
{
	if (eng == NULL || vmem == NULL || !dstar_engine_tx_prepare(eng))
		return false;
	dstarVoiceTx(true);
	return true;
}

static bool dstar_tx_go(void)
{
	return eng != NULL && dstar_engine_tx_go(eng);
}

static void dstar_tx_stop(void)
{
	if (eng != NULL) {
		dstarVoiceTx(false);
		dstar_engine_tx_stop(eng);
	}
}

static void dstar_tx_abort(void)
{
	if (eng != NULL) {
		dstarVoiceTx(false);
		dstar_engine_tx_abort(eng);
	}
}

static uint8_t dstar_tx_state(void)
{
	return eng != NULL ? (uint8_t)dstar_engine_tx_state(eng) : (uint8_t)AIR_TX_IDLE;
}

static void dstar_tx_clear(void)
{
	if (eng != NULL)
		dstar_engine_tx_clear(eng);
}

static bool dstar_tx_failed(void)
{
	return eng != NULL && dstar_engine_tx_failed(eng);
}

const radio_air_ops_t radio_dstar_air = {
	radio_dstar_running, dstar_no_tx, dstar_tx_prepare, dstar_tx_go, dstar_tx_stop, dstar_tx_abort, dstar_tx_state,
	dstar_tx_clear, dstar_tx_failed,
};

void radio_dstar_stats(radio_dstar_stats_t *out)
{
	*out = stats;
}

void radio_dstar_reset_stats(void)
{
	memset(&stats, 0, sizeof stats);
}

#endif	// CONFIG_DSTAR
