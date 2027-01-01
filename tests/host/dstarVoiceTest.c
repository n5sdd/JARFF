// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR's voice path (core/mbe/dstarVoice.h): speech-like audio through the encoder into frames, the frames back
// through the decoder to the speaker; a call that plays starts, primes, ends; frames of another call are not played
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "../../core/mbe/dstarVoice.h"

static int fails;
#define CHECK(c, ...) do { if (!(c)) { fails++; printf("FAIL %s:%d: ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)

static audio_block_cb_t cb;
static bool started, spk_on;
static bool a_start(audio_block_cb_t f, void *ctx) { (void)ctx; cb = f; started = true; return true; }
static void a_stop(void) { started = false; }
static void a_spk(bool on) { spk_on = on; }
static const hal_audio_t audio = { .start = a_start, .stop = a_stop, .speaker_pcm = a_spk };

static dstar_voice_mem_t mem;

// A vowel-like sound: a 120 Hz pulse train's harmonics under a formant envelope
static void speech(int16_t *pcm, int block)
{
	for (int i = 0; i < AUDIO_BLOCK_SAMPLES; i++) {
		double t = (block * AUDIO_BLOCK_SAMPLES + i) / 8000.0, v = 0;
		for (int h = 1; h * 120 < 3800; h++) {
			double f = h * 120.0, a = exp(-pow((f - 700) / 300, 2)) + 0.6 * exp(-pow((f - 1200) / 400, 2));
			v += a * sin(2 * M_PI * f * t);
		}
		pcm[i] = (int16_t)(v * 4000);
	}
}

static double rms(const int16_t *p)
{
	double s = 0;
	for (int i = 0; i < AUDIO_BLOCK_SAMPLES; i++)
		s += (double)p[i] * p[i];
	return sqrt(s / AUDIO_BLOCK_SAMPLES);
}

int main(void)
{
	static uint8_t frames[100][MBE2400_BYTES];
	int16_t mic[AUDIO_BLOCK_SAMPLES], spk[AUDIO_BLOCK_SAMPLES];
	int nf = 0;

	dstarVoiceInit(&audio);
	dstarVoiceBegin(&mem, 3, 8);
	// Transmit: 100 blocks of speech, the engine taking frames as they come
	dstarVoiceTx(true);
	CHECK(started, "the stream starts for a transmission");
	for (int b = 0; b < 100; b++) {
		speech(mic, b);
		cb(mic, spk, NULL);
		while (nf < 100 && dstarVoiceTxNext(frames[nf]))
			nf++;
	}
	dstarVoiceTx(false);
	CHECK(nf >= 95, "frames encoded: %d", nf);
	int silent = 0;
	for (int i = 0; i < nf; i++)
		silent += !memcmp(frames[i], mbe2400_silence, MBE2400_BYTES);
	CHECK(silent < 5, "speech isn't coded as silence (%d)", silent);

	// Receive them back
	double energy = 0;
	int played = 0;
	dstarVoiceRxStart();
	for (int b = 0; b < nf + 10; b++) {
		if (b < nf)
			dstarVoiceRxFrame(frames[b]);
		if (b == nf)
			dstarVoiceRxEnd();
		cb(NULL, spk, NULL);
		double r = rms(spk);
		energy += r;
		played += r > 50;
	}
	dstar_voice_stats_t st;
	dstarVoiceGetStats(&st);
	CHECK(st.rx_calls == 1, "one call played (%u)", st.rx_calls);
	CHECK(st.rx_frames >= (uint32_t)nf - 2 && st.rx_bad == 0, "frames decoded: %u bad %u", st.rx_frames, st.rx_bad);
	CHECK(played > nf * 8 / 10, "speech played back: %d blocks of %d", played, nf);
	CHECK(!spk_on, "the speaker off after the call");
	// A frame with its first Golay word broken: concealed, not played as is
	uint8_t bad[MBE2400_BYTES];
	memcpy(bad, frames[50], sizeof bad);
	bad[0] ^= 0xFF;
	bad[1] ^= 0xFF;
	dstarVoiceResetStats();
	dstarVoiceRxStart();
	for (int b = 0; b < 12; b++) {
		dstarVoiceRxFrame(b == 6 ? bad : frames[40 + b]);
		cb(NULL, spk, NULL);
	}
	dstarVoiceRxEnd();
	for (int b = 0; b < 6; b++)
		cb(NULL, spk, NULL);
	dstarVoiceGetStats(&st);
	CHECK(st.rx_bad == 1, "the broken frame concealed (%u)", st.rx_bad);
	dstarVoiceEnd();
	CHECK(!started, "the stream stops at the end");
	if (fails) {
		printf("dstarVoiceTest: %d failures\n", fails);
		return 1;
	}
	printf("dstarVoiceTest: ok (%.0f mean level)\n", energy / (nf + 10));
	return 0;
}
