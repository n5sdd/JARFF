// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Which mode a frequency takes: the one rule the radio core and the channel editor share
// (docs/spec/airband-and-broadcast.md 2, docs/spec/ui.md 2.1). Pure, the board descriptor aside.
#ifndef RADIO_BANDS_H
#define RADIO_BANDS_H

#include <stdbool.h>
#include <stdint.h>
#include "config.h"
#include "radio/radio_am.h"
#include "radio/radio_bcast.h"

// Listen-only bands (channels must be RX-only): air band (on a radio with AM RX) and the broadcast receiver's range
static inline bool radio_listen_band(uint32_t hz)
{
#if CONFIG_AM_RX
	if (radio_am_tx_refused(hz))
		return true;
#endif
#if CONFIG_BCAST_FM
	if (radio_bcast_band(hz))
		return true;
#endif
	(void)hz;
	return false;
}

// The amateur bands a P25 transmission may use (United States, 47 CFR 97.301): 2 m, 1.25 m and 70 cm. P25 is the
// public safety and government mode: outside these bands a P25 channel, conventional or trunked, is receive only on
// this firmware, whatever the codeplug or the system says
#define RADIO_HAM_2M_LO		144000000u
#define RADIO_HAM_2M_HI		148000000u
#define RADIO_HAM_125_LO	222000000u
#define RADIO_HAM_125_HI	225000000u
#define RADIO_HAM_70CM_LO	420000000u
#define RADIO_HAM_70CM_HI	450000000u
static inline bool radio_ham_band(uint32_t hz)
{
	return (hz >= RADIO_HAM_2M_LO && hz <= RADIO_HAM_2M_HI) || (hz >= RADIO_HAM_125_LO && hz <= RADIO_HAM_125_HI) ||
	       (hz >= RADIO_HAM_70CM_LO && hz <= RADIO_HAM_70CM_HI);
}

#endif
