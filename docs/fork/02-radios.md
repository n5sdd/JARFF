<!-- SPDX-License-Identifier: MIT -->

# The Radios

What each radio does with JARFF.

## Tested on real radios

[Radio Reference](../user/23-radios.md) in the User Manual has each radio's
keys, battery, display and installation in detail.

| | Baofeng DM-32UV | Baofeng DM-1701 | Radioddity DB25-D PRO |
|---|---|---|---|
| Kind | Handheld | Handheld | Mobile |
| Display | 240 × 320 color | 160 × 128 color | 160 × 128 color |
| Bands (transmit and receive) | 136-174, 400-480 MHz | 136-174, 400-480 MHz | 136-174, 400-480 MHz |
| Air band (AM, receive only) | 108-136 MHz | No | No |
| CB (AM, receive only) | 26.965-27.405 MHz | No | No |
| Broadcast FM receiver | 65-108 MHz | No | Chip fitted, no driver yet |
| FM, DMR | Yes | Yes | Yes |
| P25 (conventional and trunked Phase 1; Phase 2 receive) | Yes | Yes | Yes |
| NXDN, YSF | Yes | Yes | Yes |
| D-STAR (DV voice) | Yes (checked through an MMDVM hotspot) | No (flash room) | No (flash room) |
| Dual watch (A/B) | Yes | Yes | Yes |
| APRS | Yes | Yes | Yes |
| Power levels | 500 mW, 1 W, 2.5 W, 5 W, 8 W (9 W VHF) | 250 mW, 500 mW, 1 W, 2.5 W, 5 W | L--, L-, L, M, H (watts not measured) |
| Programmable keys | SK1, SK2; on Home P1, P2, Up, Down | SK1, SK2, SK3, P1, P2 | P1, P2, P3, TONE, mic P4-P7 |
| Over-the-air zone sharing | Yes | No (left out for flash room) | Yes |
| Installs with | The installer, or rfoundry over USB | The installer, or rfoundry over USB | The installer, over the programming cable |

## Simulation tested only

The firmware for these radios builds and passes its tests on a computer. It has not run on the radios themselves.
Keep a full backup and your stock firmware file. **[Tester feedback is welcome](https://github.com/n5sdd/JARFF/issues/new/choose)**, whether it works or not.

| Radio | Screen | Left out or reduced, to fit the memory |
|---|---|---|
| AnyTone AT-D578UV | 160 × 128 color | APRS over FM audio; scan priority and channel memory cover 8 zones; Last heard keeps 8 calls |
| AnyTone AT-D578UVA | 160 × 128 color | Scan priority and channel memory cover 8 zones; Last heard keeps 8 calls |
| Baofeng DM-1801 Pro | 128 × 64 black and white | Nothing |
| Baofeng DM-36 | 240 × 320 color | Nothing |
| Radioddity GD-88 | 320 × 240 color | Zone sharing; scan priority and channel memory cover 8 zones; Last heard keeps 8 calls |
| TYT MD-380 | 160 × 128 color | Nothing |
| TYT MD-9600 | 128 × 64 black and white | Zone sharing; the diagnostics screen |
| TYT MD-UV380 | 160 × 128 color | Zone sharing |
| Radtel RT-10 | None | Nothing |

The [Radio reference](../user/23-radios.md) has each radio's keys, power levels and installation steps.

## Not included

- **D-STAR** on radios other than the DM-32UV.
- **M17**, **AM broadcast**, and **NOAA weather alert (SAME)** decoding: weather channels can be listened to.
- **Transmitting P25 Phase 2**: radios receive it only.
