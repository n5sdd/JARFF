// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR voice on a channel (docs/spec/dstar.md 8): the call layer (dstar_call.h) on the shared voice engine
// (core/air/air_voice.h), as NXDN's engine is. The radio core begins it on a D-STAR channel and ends it on leaving; in
// between it receives calls, hands their voice frames to a sink (core/mbe/dstarVoice.h plays them), and transmits
// when the radio core says so. Threads as air_session.h.
#ifndef RFOUNDRY_DSTAR_ENGINE_H
#define RFOUNDRY_DSTAR_ENGINE_H

#include "config.h"
#include "dstar_call.h"
#include "../air/air_voice.h"

typedef struct {
	void (*rx_start)(const dstar_call_t *c, void *ctx);
	void (*rx_update)(const dstar_call_t *c, void *ctx);
	void (*rx_voice)(const uint8_t v[DSTAR_VOICE_BYTES], void *ctx);
	void (*rx_end)(void *ctx);
	// The encoder's next frame, false when none is ready; NULL: every frame is `silence`
	bool (*tx_voice)(uint8_t v[DSTAR_VOICE_BYTES], void *ctx);
} dstar_engine_hooks_t;

typedef struct {
	// What we send: MY (our call sign) and its suffix, UR (CQCQCQ, a call sign, or a command), RPT1 and RPT2 (the
	// repeater and its gateway, "DIRECT" both for simplex), and the slow data's text
	char my[DSTAR_CALL_LEN + 1], sfx[DSTAR_SUFFIX_LEN + 1], ur[DSTAR_CALL_LEN + 1];
	char rpt1[DSTAR_CALL_LEN + 1], rpt2[DSTAR_CALL_LEN + 1];
	char text[DSTAR_TEXT_LEN + 1];
	// Which calls play: every one (false), or only those to CQCQCQ and to us (UR our call sign)
	bool rx_mine_only;
	bool tx_inhibit;
	const uint8_t *silence;	// a voice frame of silence (DSTAR_VOICE_BYTES)
} dstar_engine_cfg_t;

typedef struct {
	bool rx_active, rx_played;
	dstar_call_t rx;		// kept after it ends (the last call heard)
	uint8_t tx;			// air_tx_state_t
	uint32_t rx_calls, tx_calls, tx_filler;
} dstar_engine_view_t;

typedef struct {
	air_voice_t av;			// first: tx_fill reaches the engine from it
	dstar_call_rx_t rx;
	dstar_call_tx_t tx;
	dstar_engine_cfg_t cfg;
	dstar_engine_hooks_t hooks;
	void *ctx;
	dstar_call_t heard;
	uint8_t frame[(DSTAR_UNIT_SYMS + 3) / 4];	// the framer's buffer: pieces of 96 symbols
	int8_t soft[DSTAR_UNIT_SYMS];			// ... and their soft values, for the header's Viterbi decoder
} dstar_engine_t;

uint32_t dstar_engine_fit(const hal_air_t *air);
bool dstar_engine_begin(dstar_engine_t *e, const hal_air_t *air, const dstar_engine_cfg_t *cfg,
			const dstar_engine_hooks_t *hooks, void *ctx);
void dstar_engine_end(dstar_engine_t *e);
void dstar_engine_retuned(dstar_engine_t *e);
void dstar_engine_set(dstar_engine_t *e, const dstar_engine_cfg_t *cfg);
bool dstar_engine_tx_prepare(dstar_engine_t *e);
bool dstar_engine_tx_go(dstar_engine_t *e);
void dstar_engine_tx_stop(dstar_engine_t *e);
void dstar_engine_tx_abort(dstar_engine_t *e);
air_tx_state_t dstar_engine_tx_state(const dstar_engine_t *e);
void dstar_engine_tx_clear(dstar_engine_t *e);
bool dstar_engine_tx_failed(const dstar_engine_t *e);
void dstar_engine_view(const dstar_engine_t *e, dstar_engine_view_t *out);

#endif
