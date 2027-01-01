<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork) -->

# D-STAR in the codeplug

Kind 104 (0x68) on the channel-mode layer ([channel-modes.md](channel-modes.md) 4). Code: `core/dstar/dstar_codeplug.c`,
the editor's `site/static/js/codeplug/mode_dstar.js`. Text fields are ASCII, NUL padded when stored; trailing spaces are
dropped when read. A call sign field holds A-Z, 0-9, space and `/`; a field with any other character reads as empty.

## 1. The radio-wide record (32 bytes)

| Bytes | Field |
|---|---|
| 0-7 | MY: our call sign. Empty: D-STAR receives, PTT is refused |
| 8-11 | MY's suffix (the radio's: "ID51"), may be empty |
| 12-31 | The text message sent in the slow data, printable ASCII |

A shorter record holds what it holds; the rest reads empty.

## 2. A channel's parameter block (25 bytes)

| Bytes | Field |
|---|---|
| 0-7 | UR: CQCQCQ, a call sign, or a gateway command. Empty reads CQCQCQ |
| 8-15 | RPT1: the repeater and its module in the 8th place ("W1XYZ  B") |
| 16-23 | RPT2: the repeater's gateway ("W1XYZ  G") |
| 24 | Flags: bit 0, play only calls to CQCQCQ and to us; the others written 0 |

RPT1 and RPT2 go together: both set for a repeater or hotspot, both empty for radio-to-radio simplex (the radio sends
DIRECT in both, without the repeater flag). One of them alone is simplex, and the editor warns. A hotspot (MMDVMHost) or
repeater drops a header without the repeater flag or whose RPT1 isn't its own call sign and module ("non repeater RF
header", "wrong repeater"), so the editor warns on a D-STAR channel with neither. The editor pads a call sign and a
module typed with one space ("W1XYZ B") so the module is the 8th character.
