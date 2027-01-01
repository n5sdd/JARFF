// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors; Stephen Davidson (N5SDD a RadioFoundry Fork)
/*
 * D-STAR voice (docs/spec/dstar.md 7) between the D-STAR engine's 72-bit frames (core/mbe/mbe2400.h, the decoder
 * runs their FEC) and the board's PCM audio (hal_audio_t): the full-rate voice path's design (imbeVoice.h), one
 * frame every 20 ms, primed with a few frames ahead.
 *
 * Threading as imbeVoice.h: dstarVoiceBegin, Poll, Tx and End in the radio core's task, dstarVoiceRx* and TxNext in the
 * provider's task, the decoder and the encoder only in the audio callback.
 */
#ifndef RFOUNDRY_DSTAR_VOICE_H
#define RFOUNDRY_DSTAR_VOICE_H

#include <stdbool.h>
#include <stdint.h>
#include "hal_audio.h"
#include "mbe2400.h"
#include "mbe_est.h"

#define DSTAR_VOICE_QUEUE	16	// frames (320 ms), power of two: they come one at a time, every 20 ms
#define DSTAR_VOICE_PRIME_MAX	(DSTAR_VOICE_QUEUE / 2)
#define DSTAR_VOICE_LEAD	2	// blocks of silence after the prime, the margin for jitter
// Encoded frames waiting for the engine at most (320 ms), power of two; a mode takes fewer (dstarVoiceBegin). A D-STAR
// transmission has 250 ms of air (the preamble, the sync and the header) ahead of the first frame
#define DSTAR_VOICE_TX_QUEUE	16

typedef struct {
	uint8_t seq;		// the call it belongs to
	uint8_t v[MBE2400_BYTES];	// as on air: the decoder runs its FEC
} dstar_voice_entry_t;

typedef struct {
	uint8_t gen;		// the transmission it belongs to
	uint8_t v[MBE2400_BYTES];
} dstar_voice_tx_entry_t;

// Everything the voice path needs while its mode runs: the queues, and the decoder's and the encoder's kept and scratch
// memory. A radio transmits or receives, so the two share the prediction state and the scratch; only the estimator's
// history is the encoder's own
typedef struct {
	dstar_voice_entry_t q[DSTAR_VOICE_QUEUE];
	dstar_voice_tx_entry_t tq[DSTAR_VOICE_TX_QUEUE];
	mbe_est_state_t est;
	mbe2400_state_t st;
	mbe_params_t pr;
	mbe_state_t ms;
	mbe_frame_t prev, cur;
	int32_t buf[MBE_BUF_WORDS];
} dstar_voice_mem_t;

typedef struct {
	uint32_t rx_in;		// frames the engine handed in
	uint32_t rx_frames;	// good frames decoded and played
	uint32_t rx_bad;	// frames the FEC could not trust (played as concealment)
	uint32_t rx_concealed;	// blocks the decoder filled from a bad or missing frame (repeat, then mute)
	uint32_t rx_calls;	// calls that started playing
	uint32_t rx_underruns;	// blocks with nothing queued during a call
	uint32_t rx_underrun_at;	// frames the call had played at its latest underrun
	uint32_t rx_overflows;	// frames dropped, queue full
	uint32_t rx_bit_errors;	// bits corrected by the FEC in good frames
	uint32_t rx_queue_max;	// most frames queued at once (of DSTAR_VOICE_QUEUE)
	uint32_t rx_peak;	// largest decoded sample (absolute) in the latest call that played
	uint32_t tx_frames;	// frames handed to the engine for transmission
	uint32_t tx_encoded;	// mic blocks encoded
	uint32_t tx_dropped;	// encoded frames dropped, queue full (the engine took none in time)
	uint32_t tx_silent;	// of tx_encoded, the frames the encoder made silence frames (no signal at all)
	uint32_t tx_mic_peak;	// largest mic sample (absolute, after the gain and its limiter) in the latest transmission
	uint32_t tx_mic_muted;	// blocks of it sent as silence: the mic gate was on (a beep, dstarVoiceSetMicGate)
	// The mic gain's limiter in the latest transmission (core/dsp/miclimit.h): the lowest gain it used, Q8 (the set
	// gain when it never cut; 256 at unity, which skips it)
	uint32_t tx_mic_low_q8;
} dstar_voice_stats_t;

// The board's PCM audio (NULL: frames are counted, nothing plays). Once, at start-up
void dstarVoiceInit(const hal_audio_t *audio);
// Start on mem (radio task, before the engine); the stream starts with the first call (dstarVoicePoll), or now
// (dstarVoiceStart). prime: frames queued before a call plays, 1..DSTAR_VOICE_PRIME_MAX;
// tx_depth: encoded frames held for the engine at most, 1..DSTAR_VOICE_TX_QUEUE
void dstarVoiceBegin(dstar_voice_mem_t *mem, uint8_t prime, uint8_t tx_depth);
void dstarVoiceStart(void);
// Radio task, every tick while it runs: starts the audio stream once a call is heard, or at once where the stream is
// slow to start (hal_audio_t.slow_start: the start is retried until the provider takes it)
void dstarVoicePoll(void);
// A transmission starts (the stream starts if it was not running; from the next block the mic is encoded) or ends.
// Radio task, around the engine's transmit calls
void dstarVoiceTx(bool on);
// Microphone gain for its transmissions, Q8 (256 = as the board delivers it), through the same peak limiter as DMR's
// (core/dsp/miclimit.h). Any task; a transmission starts at the gain set then and follows a change from its next
// block. Set through radio_set_mic_gain (radio/mic_gain.h), with the same gain DMR gets: the Mic gain step where the
// board doesn't take it, plus the board's hal_radio_t.mic_pcm_db
void dstarVoiceSetMicGainQ8(uint16_t q8);
// Decoded voice's gain on the speaker, Q8 (radio/voice_gain.h: the board's hal_radio_t.spk_voice_db), through a peak
// limiter before beeps are mixed in. MICLIMIT_UNITY (the default): as decoded. Any task; from the next block
void dstarVoiceSetSpkGainQ8(uint16_t q8);
// Stop (radio task, after the engine): the stream stops and mem is free again
void dstarVoiceEnd(void);
// Whether the voice stream runs (its callback owns hal_audio_t). Radio task only
bool dstarVoiceStreaming(void);
// Something else to hear while the stream runs (beeps), as ambeVoiceSetMixer
typedef bool (*dstar_voice_mixer_t)(int16_t *spk);
void dstarVoiceSetMixer(dstar_voice_mixer_t mixer);
// While transmitting, asked before each mic block is encoded: true sends the block as silence (a beep on the speaker
// is in the mic too), as ambeVoiceSetMicGate. NULL = none
typedef bool (*dstar_voice_mic_gate_t)(void);
void dstarVoiceSetMicGate(dstar_voice_mic_gate_t gate);
// Provider's task. A call that plays begins; its next frame as on air: frames with no
// call open begin one; it ended
void dstarVoiceRxStart(void);
void dstarVoiceRxFrame(const uint8_t v[MBE2400_BYTES]);
void dstarVoiceRxEnd(void);
// The encoder's next frame, false when none is ready
bool dstarVoiceTxNext(uint8_t v[MBE2400_BYTES]);
void dstarVoiceGetStats(dstar_voice_stats_t *out);
void dstarVoiceResetStats(void);

// The audio block callback (exposed for tests): one 20 ms block in, one out
void dstarVoiceAudioBlock(const int16_t *mic, int16_t *spk, void *ctx);

#endif
