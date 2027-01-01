<!-- SPDX-License-Identifier: MIT -->

# JARFF: What It Is

JARFF is firmware and programming software for DMR radios. It is a fork of RadioFoundry, the open,
clean-room firmware, with a Ham-Rx style screen, color themes, and features aimed at amateur and emergency
communications. The [User Manual](../user/01-introduction.md) covers everything the two have in common.

| Radios | |
|---|---|
| Tested on real radios | Baofeng DM-32UV, Baofeng DM-1701 (Retevis RT84), Radioddity DB25-D PRO |
| Simulation tested only | AnyTone AT-D578UV and AT-D578UVA, Baofeng DM-1801 Pro, Baofeng DM-36, Radioddity GD-88, TYT MD-380, TYT MD-9600, TYT MD-UV380, Radtel RT-10 |

**Have a radio from the second row? [Tester feedback is welcome](https://github.com/n5sdd/JARFF/issues/new/choose)**, whether it works or not.

It is unofficial and experimental, provided as is under the MIT License, and not tested on every radio and band.

## What the fork adds

| Area | What |
|---|---|
| Screen | The Classic style: channel name large, the frequency under it, who is talking and to which talkgroup on one line, the zone and channel number by its place in the zone, a −130 to −70 dBm signal meter on every screen. While transmitting: the power level in place of the meter, a talk timer and what's left of the time-out |
| Themes | Dark, Light, High contrast, Night, Navy, Amber, Tactical, Ocean and Slate (Settings > Display > Theme); Settings > Display > Screen style switches back to RadioFoundry's Standard style |
| Dual watch | A and B both listened to, each with its own pane; transmit on the selected one only |
| P25 | Conventional and trunked Phase 1, Phase 2 receive. Transmit only in the amateur bands (144-148, 222-225, 420-450 MHz); receive only everywhere else |
| Service limits | FRS, GMRS, MURS and marine channels transmit at no more than each service's legal power |
| Broadcast FM | On the DM-32UV: Settings > Talk & listen > FM broadcast, and Tools > FM radio |
| Programmable keys | More of each radio's keys: [The Radios](02-radios.md) |
| Codeplug Editor | Every radio menu setting and key, RadioReference downloads and imports, P25 systems built from RadioReference, DMR network talkgroups, channel groups (FRS, GMRS, MURS, NOAA, marine, air band, interoperability, amateur simplex), amateur transmit and license check, responsibility notices: [Programming](04-programming.md) |
| Launcher | The installer and the Codeplug Editor on your computer with one double-click, this firmware built in |

