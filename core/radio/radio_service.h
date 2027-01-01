// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson
// Transmit power limits of the US personal radio services and marine VHF (47 CFR 95.567 FRS, 95.1767 GMRS, 95.2767
// MURS, 80.215 marine): a channel on one of their frequencies transmits at most at the service's power, whatever level
// the channel or the radio asks for. The highest power level whose label (board_power_name: "500mW", "2.5W") is within
// the limit is used; a radio whose labels give no watts (the DB25-D's "L--" ... "H") transmits there only where the
// limit is above anything it can reach. The frequency and the channel's width tell FRS from GMRS where they share
// channels: 12.5 kHz is FRS, 25 kHz GMRS (the Codeplug Editor's channel groups make them so). Pure, the board aside.
#ifndef RADIO_SERVICE_H
#define RADIO_SERVICE_H

#include <stdbool.h>
#include <stdint.h>
#include "board.h"

#define RADIO_SERVICE_NONE	0u		// not a capped frequency
#define RADIO_SERVICE_UNREACHABLE	60000u	// a cap above anything these radios transmit (GMRS 50 W)

// The service limit at hz for a channel of width bw, in mW; RADIO_SERVICE_NONE where none applies
static inline uint32_t radio_service_cap_mw(uint32_t hz, radio_bw_t bw)
{
	bool narrow = bw != RADIO_BW_25K;
	// FRS / GMRS: 462.5625-462.7125 (FRS 1-7, GMRS interstitial): FRS 2 W, GMRS 5 W
	for (uint32_t f = 462562500u; f <= 462712500u; f += 25000u)
		if (hz == f)
			return narrow ? 2000u : 5000u;
	// 467.5625-467.7125 (FRS 8-14, GMRS 467 interstitial): 0.5 W both
	for (uint32_t f = 467562500u; f <= 467712500u; f += 25000u)
		if (hz == f)
			return 500u;
	// 462.550-462.725 (FRS 15-22, GMRS main) and the repeater inputs 467.550-467.725 (GMRS): FRS 2 W, GMRS 50 W
	for (uint32_t f = 462550000u; f <= 462725000u; f += 25000u)
		if (hz == f)
			return narrow ? 2000u : RADIO_SERVICE_UNREACHABLE;
	for (uint32_t f = 467550000u; f <= 467725000u; f += 25000u)
		if (hz == f)
			return RADIO_SERVICE_UNREACHABLE;
	// MURS: 2 W
	if (hz == 151820000u || hz == 151880000u || hz == 151940000u || hz == 154570000u || hz == 154600000u)
		return 2000u;
	// Marine VHF ship transmit (156.025-157.425 MHz): 25 W; channels 13 and 67 (bridge to bridge) 1 W
	if (hz == 156650000u || hz == 156375000u)
		return 1000u;
	if (hz >= 156025000u && hz <= 157425000u)
		return 25000u;
	return RADIO_SERVICE_NONE;
}

// A power label's watts in mW ("500mW", "2.5W", "8W"); 0 when it gives none
static inline uint32_t radio_service_label_mw(const char *s)
{
	uint32_t whole = 0, frac = 0, div = 1;
	bool digit = false, dot = false;
	for (; *s; s++) {
		if (*s >= '0' && *s <= '9') {
			digit = true;
			if (dot) {
				if (div < 1000u) {
					frac = frac * 10u + (uint32_t)(*s - '0');
					div *= 10u;
				}
			} else {
				whole = whole * 10u + (uint32_t)(*s - '0');
			}
		} else if (*s == '.' && !dot) {
			dot = true;
		} else {
			break;
		}
	}
	if (!digit)
		return 0;
	if (s[0] == 'm' && s[1] == 'W')
		return whole;
	if (s[0] == 'W')
		return whole * 1000u + frac * 1000u / div;
	return 0;
}

// The level to transmit at on hz: the one asked for, or the highest within the service limit. When no level is known
// to be within it (the DB25-D's levels have no measured watts), the lowest: the closest these radios come, which may
// still be over the limit (the Codeplug Editor's notice before a write says so)
static inline uint8_t radio_service_level(uint32_t hz, radio_bw_t bw, uint8_t level)
{
	uint32_t cap = radio_service_cap_mw(hz, bw);
	if (cap == RADIO_SERVICE_NONE || cap >= RADIO_SERVICE_UNREACHABLE)
		return level;
	uint8_t best = 0xFFu;
	for (uint8_t l = 0; l < board.power_count && l <= level; l++) {
		uint32_t mw = radio_service_label_mw(board_power_name(l, hz));
		if (mw != 0 && mw <= cap)
			best = l;
	}
	if (best == 0xFFu && cap >= 25000u) {
		// Marine's 25 W: every level of these radios is under it, labeled or not (the DB25-D's top is 25 W)
		return level;
	}
	return best == 0xFFu ? 0u : best;
}

#endif
