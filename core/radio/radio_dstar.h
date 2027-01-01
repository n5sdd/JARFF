// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR on a channel, the radio core's side (docs/spec/dstar.md 9): the engine (core/dstar/dstar_engine.h) on the
// memory the air modes share, its voice frames to and from the 2400 bit/s codec (core/mbe/dstarVoice.h) in the memory
// the DMR vocoder lends, the channel's UR, RPT1 and RPT2, who we are on air (MY and its suffix, from the codeplug's
// radio-wide D-STAR record), and a compact view for the radio view. radio_sm.c decides when D-STAR runs and keys the
// transmitter (radio_air.h); nothing here keys it. Built with CONFIG_DSTAR, as YSF's module (radio_ysf.h)
#ifndef RADIO_DSTAR_H
#define RADIO_DSTAR_H

#include <stdbool.h>
#include <stdint.h>
#include "config.h"
#include "codeplug/codeplug.h"
#include "radio/radio_air.h"

#define RADIO_DSTAR_CALL_LEN	8
#define RADIO_DSTAR_SFX_LEN	4
#define RADIO_DSTAR_TEXT_LEN	20

// view flags
#define RADIO_DSTAR_ON		0x01u	// the engine runs on this channel
#define RADIO_DSTAR_RX		0x02u	// a call is being received
#define RADIO_DSTAR_PLAYED	0x04u	// ... and plays (it passes "CQ and calls to me" where that is set)
#define RADIO_DSTAR_LATE	0x08u	// ... was entered without its header (the header came later in its slow data)
#define RADIO_DSTAR_NO_CALL	0x10u	// we have no call sign: PTT refused
#define RADIO_DSTAR_TEXT	0x20u	// the caller's text message is whole
#define RADIO_DSTAR_NO_VOICE	0x40u	// the board lends the codec no memory: calls show, and don't play

// The radio view's part (radio_view_t.dstar): the call heard now, or the last one
typedef struct {
	uint8_t flags;		// RADIO_DSTAR_*
	uint8_t tx;		// air_tx_state_t of the engine
	uint16_t fit;		// what the board's provider gives D-STAR (AIR_FIT_*), 0: nothing
	char my[RADIO_DSTAR_CALL_LEN + 1], sfx[RADIO_DSTAR_SFX_LEN + 1];	// the caller
	char ur[RADIO_DSTAR_CALL_LEN + 1], rpt1[RADIO_DSTAR_CALL_LEN + 1], rpt2[RADIO_DSTAR_CALL_LEN + 1];
	char text[RADIO_DSTAR_TEXT_LEN + 1];
	char tx_ur[RADIO_DSTAR_CALL_LEN + 1];	// what we send, in force
	bool own;		// it is our own call coming back (a hotspot's echo)
} radio_dstar_view_t;

typedef struct {
	radio_air_counts_t air;
	uint32_t headers, header_bad, late, ends_heard, voice;
	uint32_t begins, begin_fails;
} radio_dstar_stats_t;

#if CONFIG_DSTAR
extern const radio_air_ops_t radio_dstar_air;

void radio_dstar_init(void);
bool radio_dstar_fits(void);	// any task: the board's provider gives D-STAR receive or transmit
uint32_t radio_dstar_fit(void);
// A channel read from the codeplug, as the radio runs it: a live D-STAR channel (kind 0x68) becomes RADIO_MODE_DSTAR
// where the board carries D-STAR and its frequency allows a digital mode. False: left as read (parked)
bool radio_dstar_take(channel_t *ch);
// MY call sign we send: the codeplug's D-STAR record, never guessed; "" = none (PTT refused with TXDENY_NO_CALLSIGN)
void radio_dstar_callsign(char out[RADIO_DSTAR_CALL_LEN + 1]);

// Radio task. begin: the board tuned in its digital mode, its DMR stack stopped. number: the stored channel ch is
// (0: the VFO, which sends CQCQCQ simplex). False: no memory, no provider or no fit
bool radio_dstar_begin(const channel_t *ch, uint16_t number);
void radio_dstar_end(void);
bool radio_dstar_running(void);
void radio_dstar_retuned(void);
void radio_dstar_apply(const channel_t *ch, uint16_t number);
// Every tick: the view and the counters. True when the view changed
bool radio_dstar_poll(radio_dstar_view_t *v);

void radio_dstar_stats(radio_dstar_stats_t *out);
void radio_dstar_reset_stats(void);
#endif

#endif
