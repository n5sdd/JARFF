// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR digital voice (docs/spec/dstar.md): the radio header with its FEC, the voice frames' slow data, and the
// patterns on air. Bytes in, bytes out: no engine here (dstar_engine.h runs a call on the air interface).
// D-STAR is a registered trademark of Icom Incorporated. RadioFoundry is not affiliated with or endorsed by Icom.
//
// Bits on air: each byte least significant bit first. A 1 bit is the positive deviation (dibit 01, hal_air.h), a 0
// the negative (11). The voice frame's 72 bits are the 2400 bit/s MBE codec's frame as it is (core/mbe/mbe2400.h).
#ifndef RFOUNDRY_DSTAR_H
#define RFOUNDRY_DSTAR_H

#include <stdbool.h>
#include <stdint.h>

#define DSTAR_CALL_LEN		8	// a call sign field, space padded
#define DSTAR_SUFFIX_LEN	4	// MY's second field (the radio's suffix: "ID51")
#define DSTAR_HEADER_BYTES	41	// flags 3, RPT2, RPT1, UR, MY, suffix, CRC 2 (little endian)
#define DSTAR_HEADER_BITS	660	// on air: 330 bits through the rate 1/2 code, interleaved, scrambled
#define DSTAR_HEADER_AIR_BYTES	83	// the 660 air bits, least significant first (bits 660..663 zero)
#define DSTAR_VOICE_BYTES	9	// a voice frame: the codec's 72 bits
#define DSTAR_VOICE_BITS	72
#define DSTAR_SLOW_BYTES	3	// the slow data behind each voice frame
#define DSTAR_FRAME_BITS	96
#define DSTAR_SUPERFRAME	21	// frame 0 of each carries the data sync in its slow data
#define DSTAR_TEXT_LEN		20	// the slow data's text message

// Header flag byte 0
#define DSTAR_FLAG_DATA		0x80u
#define DSTAR_FLAG_REPEATER	0x40u	// through a repeater (RPT1 and RPT2 used)
#define DSTAR_FLAG_INTERRUPTED	0x20u
#define DSTAR_FLAG_CONTROL	0x10u
#define DSTAR_FLAG_URGENT	0x08u

typedef struct {
	uint8_t flags[3];
	char rpt2[DSTAR_CALL_LEN];	// the gateway / destination repeater ("W1ABC  G")
	char rpt1[DSTAR_CALL_LEN];	// the repeater heard ("W1ABC  B"); both "DIRECT" simplex
	char ur[DSTAR_CALL_LEN];	// YOUR: "CQCQCQ", a call sign, or a command
	char my[DSTAR_CALL_LEN];	// the caller
	char sfx[DSTAR_SUFFIX_LEN];
} dstar_header_t;

// The patterns on air, each byte least significant bit first
extern const uint8_t dstar_data_sync[DSTAR_SLOW_BYTES];	// 55 2D 16: frame 0's slow data
extern const uint8_t dstar_slow_scramble[DSTAR_SLOW_BYTES];	// 70 4F 93: XORed on every other frame's slow data
extern const uint8_t dstar_end_pattern[6];			// 55 55 55 55 C8 7A: after the last frame
// The 24 bits ahead of the header: the preamble's last four (0101), then the frame sync with the bit sync's tail
#define DSTAR_HEADER_SYNC_BITS	24
extern const uint8_t dstar_header_sync[3];

// CRC-CCITT as the header has it: reflected (0x8408), from 0xFFFF, inverted
uint16_t dstar_crc(const uint8_t *b, unsigned n);

// The 41 bytes of a header, its CRC included; unpack: false when the CRC doesn't hold (h is filled anyway)
void dstar_header_pack(const dstar_header_t *h, uint8_t b[DSTAR_HEADER_BYTES]);
bool dstar_header_unpack(const uint8_t b[DSTAR_HEADER_BYTES], dstar_header_t *h);

// The header through its FEC: the rate 1/2 code (K = 3, 7 and 5), the 24-row interleave, the x^7 + x^4 + 1 scrambler
void dstar_header_encode(const uint8_t b[DSTAR_HEADER_BYTES], uint8_t air[DSTAR_HEADER_AIR_BYTES]);
// Back, from one soft value per air bit (positive a 1, its size the confidence; a hard bit is +-1). Returns the code
// bits that disagreed with the path chosen (0 clean), or -1 when the CRC still fails after it
int dstar_header_decode(const int8_t soft[DSTAR_HEADER_BITS], uint8_t b[DSTAR_HEADER_BYTES]);

// Call sign fields: a C string into a space-padded field, and back (trailing spaces cut)
void dstar_field_set(char *field, unsigned len, const char *s);
void dstar_field_get(const char *field, unsigned len, char *out);	// out: len + 1 bytes

// ── Slow data (the 3 bytes behind each voice frame; frames 1 to 20 of a superframe, two to a 6-byte block) ──
#define DSTAR_SLOW_TEXT		0x40u	// 0x40..0x43: a quarter of the text message, 5 bytes
#define DSTAR_SLOW_HEADER	0x50u	// 0x5n: n bytes (1..5) of the header again
#define DSTAR_SLOW_GPS		0x30u	// 0x3n: n bytes of GPS / D-PRS text
#define DSTAR_SLOW_FILL		0x66u

typedef struct {
	uint8_t hdr[DSTAR_HEADER_BYTES];
	uint8_t text[DSTAR_TEXT_LEN];
	bool has_text;
	uint16_t block;			// blocks sent
	uint8_t cur[6];
} dstar_slow_tx_t;

void dstar_slow_tx_init(dstar_slow_tx_t *s, const uint8_t hdr[DSTAR_HEADER_BYTES], const char *text);
// The slow data for frame `frame` of the superframe (0..20), scrambled as on air: frame 0 is the data sync
void dstar_slow_tx_next(dstar_slow_tx_t *s, uint8_t frame, uint8_t out[DSTAR_SLOW_BYTES]);

typedef struct {
	uint8_t blk[6];
	bool first_half;		// blk holds the first half of a block
	uint8_t text[DSTAR_TEXT_LEN];
	uint8_t text_have;		// bit n: quarter n received
	uint8_t hring[DSTAR_HEADER_BYTES];	// the latest header bytes, a ring
	uint8_t hn, hpos;
} dstar_slow_rx_t;

#define DSTAR_SLOW_GOT_TEXT	1	// the text message is whole (dstar_slow_rx_text)
#define DSTAR_SLOW_GOT_HEADER	2	// a header with a good CRC (dstar_slow_rx_header)

void dstar_slow_rx_reset(dstar_slow_rx_t *s);
// Frame `frame` of the superframe's slow data as on air (scrambled); frame 0 is the sync and is ignored
int dstar_slow_rx_put(dstar_slow_rx_t *s, uint8_t frame, const uint8_t in[DSTAR_SLOW_BYTES]);
void dstar_slow_rx_text(const dstar_slow_rx_t *s, char out[DSTAR_TEXT_LEN + 1]);
void dstar_slow_rx_header(const dstar_slow_rx_t *s, uint8_t out[DSTAR_HEADER_BYTES]);

#endif
