// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR channels in the codeplug (dstar_codeplug.h, docs/spec/dstar-codeplug.md)
#include <string.h>
#include "config.h"
#include "dstar/dstar_codeplug.h"
#include "codeplug/codeplug_modes.h"
#if CONFIG_DSTAR
#include "codeplug/codeplug_tag.h"
#include "codeplug/codeplug_records.h"
#endif

bool dstar_cp_call_char(uint8_t c)
{
	return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || c == ' ' || c == '/';
}

static bool text_char(uint8_t c)
{
	return c >= 0x20 && c < 0x7f;
}

// A stored field: up to the first NUL, trailing spaces dropped; "" when any character is outside `ok`
static void field_get(char *out, const uint8_t *b, uint8_t n, bool (*ok)(uint8_t c))
{
	uint8_t len = 0;

	while (len < n && b[len] != 0)
		len++;
	while (len > 0 && b[len - 1] == ' ')
		len--;
	for (uint8_t i = 0; i < len; i++) {
		if (!ok(b[i])) {
			out[0] = '\0';
			return;
		}
		out[i] = (char)b[i];
	}
	out[len] = '\0';
}

static void field_put(uint8_t *out, const char *s, uint8_t n)
{
	memset(out, 0, n);
	memcpy(out, s, strnlen(s, n));
}

// RPT1 / RPT2 as hotspots and repeaters compare them: the call sign, then the module letter in the 8th place
// ("W1XYZ B" -> "W1XYZ  B"). A codeplug written before the editor padded them (v0.4.4) has the short form, which
// MMDVMHost rejects as "RF header for wrong repeater" (JARFF v0.5.2)
void dstar_cp_pad_rpt(char f[DSTAR_CP_CALL + 1])
{
	size_t n = strnlen(f, DSTAR_CP_CALL);
	size_t call = 0, sp;

	while (n > 0 && f[n - 1] == ' ')
		n--;
	if (n < 3 || n >= DSTAR_CP_CALL || f[n - 1] < 'A' || f[n - 1] > 'Z' || f[n - 2] != ' ')
		return;		// already 8 long, or no "call letter" form
	while (call < n && f[call] != ' ')
		call++;
	for (sp = call; sp < n - 1; sp++)
		if (f[sp] != ' ')
			return;		// more than one word before the letter
	if (call < 3)
		return;
	char m = f[n - 1];
	memset(f + call, ' ', DSTAR_CP_CALL - 1 - call);
	f[DSTAR_CP_CALL - 1] = m;
	f[DSTAR_CP_CALL] = '\0';
}

void dstar_chan_decode(const uint8_t *b, int len, dstar_chan_t *out)
{
	uint8_t rec[DSTAR_CP_CHAN_LEN] = { 0 };

	if (len > 0)
		memcpy(rec, b, (size_t)len < sizeof rec ? (size_t)len : sizeof rec);
	field_get(out->ur, rec, DSTAR_CP_CALL, dstar_cp_call_char);
	field_get(out->rpt1, rec + DSTAR_CP_CALL, DSTAR_CP_CALL, dstar_cp_call_char);
	field_get(out->rpt2, rec + 2 * DSTAR_CP_CALL, DSTAR_CP_CALL, dstar_cp_call_char);
	out->rx_mine_only = (rec[3 * DSTAR_CP_CALL] & DSTAR_CP_FLAG_MINE) != 0;
}

void dstar_chan_encode(const dstar_chan_t *c, uint8_t out[DSTAR_CP_CHAN_LEN])
{
	field_put(out, c->ur, DSTAR_CP_CALL);
	field_put(out + DSTAR_CP_CALL, c->rpt1, DSTAR_CP_CALL);
	field_put(out + 2 * DSTAR_CP_CALL, c->rpt2, DSTAR_CP_CALL);
	out[3 * DSTAR_CP_CALL] = c->rx_mine_only ? DSTAR_CP_FLAG_MINE : 0u;
}

void dstar_radio_decode(const uint8_t *b, int len, dstar_radio_t *out)
{
	uint8_t rec[DSTAR_CP_RADIO_LEN] = { 0 };

	if (len > 0)
		memcpy(rec, b, (size_t)len < sizeof rec ? (size_t)len : sizeof rec);
	field_get(out->my, rec, DSTAR_CP_CALL, dstar_cp_call_char);
	field_get(out->sfx, rec + DSTAR_CP_CALL, DSTAR_CP_SFX, dstar_cp_call_char);
	field_get(out->text, rec + DSTAR_CP_CALL + DSTAR_CP_SFX, DSTAR_CP_TEXT, text_char);
}

void dstar_radio_encode(const dstar_radio_t *r, uint8_t out[DSTAR_CP_RADIO_LEN])
{
	field_put(out, r->my, DSTAR_CP_CALL);
	field_put(out + DSTAR_CP_CALL, r->sfx, DSTAR_CP_SFX);
	field_put(out + DSTAR_CP_CALL + DSTAR_CP_SFX, r->text, DSTAR_CP_TEXT);
}

#if CONFIG_DSTAR
void dstar_radio_load(dstar_radio_t *out)
{
	uint8_t b[DSTAR_CP_RADIO_LEN + 8];

	dstar_radio_decode(b, codeplug_mode_settings(CODEPLUG_KIND_DSTAR, b, sizeof b), out);
}

bool dstar_chan_load(uint16_t number, const channel_t *ch, dstar_chan_t *out)
{
	uint8_t b[DSTAR_CP_CHAN_LEN + 8u + CODEPLUG_TAG_HEAD_MAX];
	const int cap = (int)(sizeof b - CODEPLUG_TAG_HEAD_MAX);
	int len;

	if (ch->kind != CODEPLUG_KIND_DSTAR)
		return false;
	len = codeplug_tag_params(number, ch, b, (uint16_t)cap);
	if (len < 0)
		return false;
	dstar_chan_decode(b, len < cap ? len : cap, out);
	return true;
}
#endif
