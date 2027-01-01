// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR channels in the codeplug (docs/spec/dstar-codeplug.md): kind 104 (0x68) on the channel-mode layer. The codec
// from the stored bytes to plain structs the radio core sets the D-STAR engine up from. Built with CONFIG_DSTAR
#ifndef RFOUNDRY_DSTAR_CODEPLUG_H
#define RFOUNDRY_DSTAR_CODEPLUG_H

#include <stdbool.h>
#include <stdint.h>
#include "codeplug/codeplug.h"

#define DSTAR_CP_CALL		8u	// a call sign field: A-Z, 0-9, space and '/', space padded on air
#define DSTAR_CP_SFX		4u
#define DSTAR_CP_TEXT		20u

// A channel's parameter block (2): UR, RPT1, RPT2, flags
#define DSTAR_CP_CHAN_LEN	25u
#define DSTAR_CP_FLAG_MINE	0x01u	// play only calls to CQCQCQ and to us
typedef struct {
	char ur[DSTAR_CP_CALL + 1];	// "" reads as CQCQCQ
	char rpt1[DSTAR_CP_CALL + 1];	// "" with rpt2 "": simplex (DIRECT)
	char rpt2[DSTAR_CP_CALL + 1];
	bool rx_mine_only;
} dstar_chan_t;

// The radio-wide record (1): MY call sign, its suffix, the text message. The call sign is never guessed: "" = none, and
// PTT is refused
#define DSTAR_CP_RADIO_LEN	(DSTAR_CP_CALL + DSTAR_CP_SFX + DSTAR_CP_TEXT)
typedef struct {
	char my[DSTAR_CP_CALL + 1];
	char sfx[DSTAR_CP_SFX + 1];
	char text[DSTAR_CP_TEXT + 1];
} dstar_radio_t;

// A call sign field's characters (and the suffix's)
bool dstar_cp_call_char(uint8_t c);
// A short or empty block takes the defaults (CQCQCQ, simplex, every call); a field with a character out of range reads ""
// RPT1 / RPT2 padded in place so the module letter is the 8th character ("W1XYZ B" -> "W1XYZ  B"); other forms as they are
void dstar_cp_pad_rpt(char f[DSTAR_CP_CALL + 1]);
void dstar_chan_decode(const uint8_t *b, int len, dstar_chan_t *out);
void dstar_chan_encode(const dstar_chan_t *c, uint8_t out[DSTAR_CP_CHAN_LEN]);
void dstar_radio_decode(const uint8_t *b, int len, dstar_radio_t *out);
void dstar_radio_encode(const dstar_radio_t *r, uint8_t out[DSTAR_CP_RADIO_LEN]);

#if CONFIG_DSTAR
void dstar_radio_load(dstar_radio_t *out);
// Channel number's block from its tag (ch read by codeplug_channel); false when it isn't a live D-STAR channel
bool dstar_chan_load(uint16_t number, const channel_t *ch, dstar_chan_t *out);
#endif

#endif
