// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR's call layer (docs/spec/dstar.md 6): the framer's mode (air_framer.h), a call received from its header or
// joined late at a data sync, its voice frames and slow data; and a transmission's symbols. The engine
// (dstar_engine.h) runs it on the air interface.
//
// The framer's units: the header's, from the sync's last symbol to the first voice frame's 72 bits (733 symbols),
// then superframes of 21 x 96 symbols, each 96 from where a frame's slow data sits: its 24 bits, then the next frame's
// 72 voice bits. The data sync (frame 0's slow data) so opens a unit, where the framer looks for it once a unit, and a
// receiver that comes in during a call locks on it. The framer hands both in pieces of 96 symbols.
#ifndef RFOUNDRY_DSTAR_CALL_H
#define RFOUNDRY_DSTAR_CALL_H

#include <stdbool.h>
#include <stdint.h>

#include "dstar.h"
#include "../air/air_framer.h"

#define DSTAR_UNIT_SYMS		96	// a piece: one frame's slow data and the next frame's voice
#define DSTAR_SF_SYMS		(DSTAR_SUPERFRAME * DSTAR_UNIT_SYMS)
#define DSTAR_HEAD_UNIT_SYMS	(1 + DSTAR_HEADER_BITS + DSTAR_VOICE_BITS)
#define DSTAR_SYNC_HEADER	0	// air_sync_t ids
#define DSTAR_SYNC_DATA		1
#define DSTAR_PREAMBLE_BITS	512	// 107 ms of 1010..., as an MMDVM modem sends ahead of the sync
#define DSTAR_TX_BUF_SYMS	(DSTAR_HEADER_SYNC_BITS + DSTAR_HEADER_BITS)

extern const air_mode_t dstar_air_mode;

// A call as heard
typedef struct {
	dstar_header_t hdr;
	bool have_header;		// from the radio header, or from the slow data (a late entry)
	bool late;			// joined at a data sync
	char text[DSTAR_TEXT_LEN + 1];	// the slow data's text message, "" none yet
	uint32_t frames;		// voice frames
	uint16_t hdr_errs;		// bits the header's FEC corrected
} dstar_call_t;

typedef struct {
	void (*start)(const dstar_call_t *c, void *ctx);
	void (*update)(const dstar_call_t *c, void *ctx);	// the header came from the slow data, or the text
	void (*voice)(const uint8_t v[DSTAR_VOICE_BYTES], void *ctx);
	void (*end)(void *ctx);
} dstar_call_sink_t;

typedef struct {
	uint32_t calls, late, headers, header_fail, frames, ends, lost;
} dstar_call_stats_t;

typedef struct {
	const dstar_call_sink_t *sink;
	void *ctx;
	bool active;
	dstar_call_t call;
	bool pend;			// out of a call: a superframe opened with a data sync; the next one's confirms it
	bool head;			// the unit coming in is the header's
	int8_t hsoft[DSTAR_HEADER_BITS];	// the header unit's air bits, as they come in pieces
	uint8_t v0[DSTAR_VOICE_BYTES];		// ... and its first voice frame
	dstar_slow_rx_t slow;
	dstar_call_stats_t stats;
} dstar_call_rx_t;

void dstar_call_rx_init(dstar_call_rx_t *c, const dstar_call_sink_t *sink, void *ctx);

// ── Transmit ──
typedef struct {
	uint8_t state;
	uint8_t hdr[DSTAR_HEADER_BYTES];
	dstar_slow_tx_t slow;
	uint8_t syms[DSTAR_TX_BUF_SYMS / 4 + 1];	// dibits (air_syms.h)
	uint16_t nsyms, ready, sent;
	uint16_t pre_left;		// preamble symbols still to go
	uint8_t frame;			// superframe position of the frame being built
	bool ending;
	uint32_t voice_frames;
} dstar_call_tx_t;

void dstar_call_tx_begin(dstar_call_tx_t *t, const dstar_header_t *h, const char *text);
uint16_t dstar_call_tx_ready(const dstar_call_tx_t *t, uint16_t *first);
const uint8_t *dstar_call_tx_syms(const dstar_call_tx_t *t);
void dstar_call_tx_sent(dstar_call_tx_t *t, uint16_t n);
// The next voice frame: false when the frame being sent isn't waiting for one
bool dstar_call_tx_voice(dstar_call_tx_t *t, const uint8_t v[DSTAR_VOICE_BYTES]);
// The operator let go: the frame in hand finishes (with silence when it has no voice yet), then the end pattern
void dstar_call_tx_end(dstar_call_tx_t *t, const uint8_t silence[DSTAR_VOICE_BYTES]);
bool dstar_call_tx_done(const dstar_call_tx_t *t);

#endif
