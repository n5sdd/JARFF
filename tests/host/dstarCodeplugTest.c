// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// D-STAR's codeplug codec (core/dstar/dstar_codeplug.c): the channel block and the radio-wide record round trip, a
// short block takes the defaults, a field with a character out of range reads ""
#include <stdio.h>
#include <string.h>
#include "dstar/dstar_codeplug.h"

static int fails;
#define CHECK(c) do { if (!(c)) { printf("FAIL %s:%d %s\n", __FILE__, __LINE__, #c); fails++; } } while (0)

int main(void)
{
	dstar_chan_t c = { "CQCQCQ", "W1XYZ  B", "W1XYZ  G", true }, d;
	uint8_t b[DSTAR_CP_CHAN_LEN];

	dstar_chan_encode(&c, b);
	dstar_chan_decode(b, sizeof b, &d);
	CHECK(strcmp(d.ur, "CQCQCQ") == 0 && strcmp(d.rpt1, "W1XYZ  B") == 0 && strcmp(d.rpt2, "W1XYZ  G") == 0 && d.rx_mine_only);
	dstar_chan_decode(b, 0, &d);
	CHECK(d.ur[0] == '\0' && d.rpt1[0] == '\0' && !d.rx_mine_only);
	b[2] = 'q';	// lower case is not a call sign character
	dstar_chan_decode(b, sizeof b, &d);
	CHECK(d.ur[0] == '\0' && strcmp(d.rpt1, "W1XYZ  B") == 0);

	dstar_radio_t r = { "N0CALL", "ID51", "Hello 20500" }, s;
	uint8_t rb[DSTAR_CP_RADIO_LEN];
	dstar_radio_encode(&r, rb);
	dstar_radio_decode(rb, sizeof rb, &s);
	CHECK(strcmp(s.my, "N0CALL") == 0 && strcmp(s.sfx, "ID51") == 0 && strcmp(s.text, "Hello 20500") == 0);
	dstar_radio_decode(rb, 6, &s);	// a short record: what it holds
	CHECK(strcmp(s.my, "N0CALL") == 0 && s.sfx[0] == '\0' && s.text[0] == '\0');
	// RPT1 / RPT2 padded so the module letter is the 8th character (a codeplug from before the editor padded them)
	{
		static const char *const cases[][2] = {
			{ "W1XYZ B", "W1XYZ  B" }, { "W1XYZ  B", "W1XYZ  B" }, { "N0CALL B", "N0CALL B" }, { "N0CALL G", "N0CALL G" },
			{ "K1A G", "K1A    G" }, { "W1XYZ B ", "W1XYZ  B" }, { "DIRECT", "DIRECT" }, { "", "" }, { "A B", "A B" },
			{ "W1 X B", "W1 X B" }, { "W1XYZ 1", "W1XYZ 1" },
		};
		for (size_t i = 0; i < sizeof cases / sizeof cases[0]; i++) {
			char f[DSTAR_CP_CALL + 1] = { 0 };
			strncpy(f, cases[i][0], DSTAR_CP_CALL);
			dstar_cp_pad_rpt(f);
			if (strcmp(f, cases[i][1]) != 0) {
				printf("FAIL pad \"%s\": \"%s\", wanted \"%s\"\n", cases[i][0], f, cases[i][1]);
				fails++;
			}
		}
	}
	printf("dstarCodeplugTest: %s\n", fails ? "FAILED" : "ok");
	return fails != 0;
}
