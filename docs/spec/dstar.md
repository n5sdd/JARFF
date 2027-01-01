<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork) -->

# D-STAR

D-STAR digital voice (DV mode) in JARFF. Switch: `CONFIG_DSTAR` ([build-config.md](../build-config.md)),
on from v0.4 on a board with the code space for it (checked on air on the DM-32UV from v0.5.2; the board's `config.mk` and
[feature-matrix.md](../feature-matrix.md) say which), off on the others. Code: `core/dstar/`, the voice path
`core/mbe/dstarVoice.c`.

D-STAR is a registered trademark of Icom Incorporated. RadioFoundry is not affiliated with or endorsed by Icom.

| Part | State |
|---|---|
| Header: CRC, rate 1/2 code, interleave, scrambler (3) | written, host tested against the MMDVM modem's output bit for bit |
| Voice frames and the patterns on air (4) | written, host tested |
| Slow data: text message, the header again (5) | written, host tested |
| Call layer: the framer's mode, late entry, the end (6) | written, host tested through the framer |
| Voice path on the 2400 bit/s codec (7) | written, host tested (speech through the encoder and back) |
| Engine on the shared voice engine (8) | written, host tested (two engines on made-up providers) |
| GMSK through the soft modem (2) | written, host tested (transmitter to receiver, with noise) |
| Codeplug: kind 104 (0x68), the channel's UR, RPT1, RPT2; MY, suffix, text ([dstar-codeplug.md](dstar-codeplug.md)) | written, host tested (C and the editor) |
| The radio core's D-STAR channel mode (9) | written; on the DM-32UV checked on air (below) |
| Screens: Home's call line (MY/suffix > UR), the talk line (UR), dual watch's caller | written |
| On air | checked on air on the DM-32UV through an MMDVM hotspot (MMDVM_HS hat, WPSD), both ways: the hotspot takes the header and the voice at 0.0 % BER, the radio plays the reflector's calls (v0.5.2, 2026-12-20). On the DM-32UV the transmit goes through the HR_C7000's own 2-level modulator (its DMR pulse, `AIR_FIT_SHAPE_APPROX`), not Gaussian: an MMDVM receiver takes it as it is. Not yet tried: radio to radio, and a repeater |

## 1. Bits on air

Each byte goes least significant bit first. A 1 is the positive deviation (dibit 01, [air-interface.md](air-interface.md) 2), a 0
the negative (11). This is the order and the sense of the MMDVM modem firmware, whose levels are the negatives of the
standard's for every mode (its YSF +3 symbol is a negative level too).

## 2. Modulation

GMSK at 4800 bit/s, BT 0.5, deviation 1.2 kHz (modulation index 0.5): `dstar_air_mode` (`core/dstar/dstar_call.c`),
`AIR_SHAPE_GAUSS`, `shape_param` 50, 2 levels. The soft modem's transmitter has the pulse (`pulse_gmsk`,
`core/air/air_softmodem_tx.c`): a bit's rectangle through a Gaussian filter, Phi((t + 1/2) / s) - Phi((t - 1/2) / s)
with s = sqrt(ln 2) / (2 pi BT), each phase summing to one bit's level. The radios' modem chips have no Gaussian
shaping in their symbol path, so D-STAR goes through the soft modem on the boards' baseband taps both ways.

## 3. The radio header

41 bytes: flags (3), RPT2 (8), RPT1 (8), YOUR (8), MY (8), MY's suffix (4), CRC (2, little endian). Call sign fields are
space padded. Flag byte 0: 0x80 data, 0x40 through a repeater, 0x20 interrupted, 0x10 control, 0x08 urgent.

| Step | What |
|---|---|
| CRC | CRC-CCITT reflected (0x8408), from 0xFFFF, inverted, over the first 39 bytes |
| Code | rate 1/2, constraint length 3: for each of the 328 bits (least significant first) and two zero tail bits, first d + d1 + d2, then d + d2: 660 bits |
| Interleave | coded bit i to air bit (i / 24) + o(i mod 24), o(r) = 28 r for r < 12, else 336 + 27 (r - 12): 24 rows, the first 12 of 28 bits, the rest of 27 |
| Scramble | air bit a XORed with bit a of x^7 + x^4 + 1 from all ones (the bit out is bit 6 XOR bit 3 of the register, shifted in) |

Ahead of it on air: the preamble (1010..., 512 bits sent), then 0101 0111 0110 0101 0000 (the bit sync's tail and the
frame sync). The receiver's pattern is the preamble's last 4 bits with those 20 (`dstar_header_sync`); the header's unit
starts at its last symbol. Decoding: a Viterbi decoder over the code's 4 states on soft values, the survivors one bit a
state a step (330 bytes); a header whose CRC fails after it is dropped.

## 4. Voice frames

After the header, frames of 96 bits: the 72-bit voice frame (the 2400 bit/s codec's frame as it is,
[mbe-2400.md](mbe-2400.md) 3), then 3 bytes of slow data. 21 frames make a superframe; frame 0's slow data is the data
sync 55 2D 16, the others' slow data is XORed with 70 4F 93. After the last frame: 55 55 55 55 C8 7A (the end).

## 5. Slow data

Frames 1 to 20 of a superframe carry 10 blocks of 6 bytes, a block in two frames; frame 0 carries none (a block never
spans it). A block's first byte: 0x40..0x43 a quarter of the 20-character text message (5 bytes), 0x5n n bytes (1..5)
of the header again, 0x3n n bytes of GPS / D-PRS text, 0x66 fill.

Sent (`dstar_slow_tx_next`): the text's four quarters when there is a text, then the header in nine blocks (eight of 5
bytes, one of 1) and a fill block, again and again. Received (`dstar_slow_rx_put`): the text when its four quarters are
in; the header from a ring of the latest 41 header bytes, whole when they hold its CRC, which is how a receiver that
missed the radio header learns who is calling.

## 6. The call layer

The framer's units ([air-interface.md](air-interface.md) 5): the header's, from the header pattern's last symbol to the
first voice frame's 72 bits (733 symbols), then superframes of 21 x 96 symbols, each 96 from where a frame's slow data
sits: its 24 bits, then the next frame's 72 voice bits. So the data sync opens a unit, where the framer looks for its
pattern once a unit; a superframe without it counts as missed, two in a row and the signal is lost. The framer hands
both kinds of unit in pieces of 96 symbols; a piece's offset is its place in the superframe.

| Event | What |
|---|---|
| Header unit | decoded; its CRC good: a call starts with its fields, and the first voice frame plays |
| Superframe piece | slow data to the slow data decoder; the voice bits are the next frame's |
| The end pattern (48 bits where the next voice frame would be, 4 bits wrong at most) | the call ends |
| Late entry | two superframes in a row that open with the data sync start a call without its header; the header then comes from the slow data. A 24-bit pattern at 2 errors turns up in noise now and then: one alone starts nothing |

A transmission (`dstar_call_tx_*`): the preamble, the header pattern's 20 bits and the header, then each voice frame
with its slow data once the encoder has it (silence when it falls behind), then the end and 24 bits of preamble.

## 7. Voice path

`core/mbe/dstarVoice.c`: the full-rate voice path's design (`core/imbe/imbeVoice.c`) with the 2400 bit/s codec. Frames
come one every 20 ms; the decoder runs their FEC and conceals a bad one (repeats the last good one, fading, then
mutes). The encoder runs in the audio callback while transmitting; its frames wait for the engine in a queue of 16.

## 8. The engine

`core/dstar/dstar_engine.c` on the shared voice engine (`core/air/air_voice.h`), as NXDN's: its configuration is what
the header sends (MY and suffix, UR, RPT1 and RPT2, "DIRECT" both for simplex, with the repeater flag when not), the
slow data's text, and the squelch: every call, or only those to CQCQCQ and to our call sign. No call sign: no
transmission (every D-STAR header carries the caller's).

## 9. The radio core

`core/radio/radio_dstar.c`, as YSF's module: a stored channel of kind 104 runs as `RADIO_MODE_DSTAR` where the board's air
interface carries D-STAR's GMSK (`radio_dstar_fits`), the board in its digital mode with its DMR stack stopped. The engine runs
in the memory the air modes share (`radio_air_mem.c`), the voice codec in the memory the DMR vocoder lends; a board that
lends none shows calls and doesn't play them, and PTT is refused (`TXDENY_NO_CODEC`). PTT without MY in the codeplug is
refused with `TXDENY_NO_CALLSIGN`. RPT1 and RPT2 are padded so the module letter is the 8th character when the header is built (`dstar_cp_pad_rpt`, v0.5.2): MMDVMHost compares RPT1 with its call sign padded so, and rejects "W1XYZ B" as "RF header for wrong repeater". The VFO sends CQCQCQ simplex (RPT1 and RPT2 DIRECT). RPT1 and RPT2 go together: a channel
with only one of them is simplex.

## 10. Tests

| Test | What |
|---|---|
| `tests/host/dstarTest.c` | the header's bytes and CRC and its 660 air bits against what the MMDVM modem sends for the same headers; decoded clean, with 1 % of the bits wrong (200 trials), with a 20-bit burst; noise rejected; the fields; the slow data's text and header round trip |
| `tests/host/dstarCallTest.c` | the profile's patterns are the bits on air; a transmission through the framer into the receiver, hard and soft: one call, its header, every voice frame in order, its text, its end; with errors on air; late entry with the header from the slow data; noise: no call |
| `tests/host/dstarModemTest.c` | the GMSK transmitter at 24 kHz (deviation about 1.2 kHz) into the soft modem's receiver, the framer and the call layer, clean and with noise at a third of the deviation: the header, all 100 voice frames exact, the text |
| `tests/host/dstarVoiceTest.c` | speech through the encoder (not coded as silence), back through the decoder to the speaker; one call played; a frame with a broken Golay word concealed |
| `tests/host/dstarEngineTest.c` | two engines on made-up providers: a call heard with its header, voice in order and text, the air never dry; an encoder stall covered with silence; the squelch on UR; no transmit without a call sign |
