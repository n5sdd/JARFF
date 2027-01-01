// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson
// JARFF: the voice pack the Codeplug Editor writes (site/static/js/codeplug/voicepack.js), a
// block of the custom data area: "N5VP", version 1, word count, 2 spare, 8 id, each word's bytes (2 each), the words
#ifndef RFOUNDRY_VOICE_PACK_H
#define RFOUNDRY_VOICE_PACK_H

#include <stdbool.h>
#include <stdint.h>

#define VOICE_PACK_TYPE	0x4E355650u

// Say "channel <number>" from the pack. False when the codeplug has none
bool voice_pack_say_channel(uint16_t number, uint8_t level, bool shared);

#endif
