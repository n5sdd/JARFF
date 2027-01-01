# JARFF

![JARFF: Just Another Radio Foundry Fork, by N5SDD](docs/brand/banner.png)

**Just Another Radio Foundry Fork**, by N5SDD. A free, non-commercial project for the ham radio hobby.

Firmware and programming software for DMR radios.

- **Tested on real radios:** Baofeng DM-32UV, Baofeng DM-1701 (Retevis RT84), Radioddity DB25-D Pro
- **Simulation tested only:** AnyTone AT-D578UV and AT-D578UVA, Baofeng DM-1801 Pro, Baofeng DM-36, Radioddity GD-88,
  TYT MD-380, TYT MD-9600, TYT MD-UV380, Radtel RT-10. [Tester feedback is welcome](https://github.com/n5sdd/JARFF/issues/new/choose).

**Version v1.0 RC1.** Back up your radio and keep your stock
firmware file before installing.

| Home, FM | Home, DMR (Navy) | Dual watch |
|---|---|---|
| ![FM home screen](docs/ux/screens/240x320i10x5_home_fm.png) | ![DMR home screen](docs/ux/screens/240x320i10x5_home_dmr__navy.png) | ![Dual watch during a call](docs/ux/screens/240x320i10x5_fork_dual_watch_call.png) |

| P25 call | Talk timer | Startup |
|---|---|---|
| ![P25 call](docs/ux/screens/240x320i10x5_fork_p25_call.png) | ![Talk timer while transmitting](docs/ux/screens/240x320i10x5_fork_tx_timer.png) | ![Startup screen](docs/ux/screens/240x320i10x5_boot.png) |

*Pictures are from the screen simulator.*

## What this fork adds

**On the radio**

- A channel-first **Classic** screen style with a signal meter, talk timer and color themes
- Dual watch with both channels on screen
- Visual zone scan with adjustable speed, or a plain scanning screen; scan off returns you to your starting channel
- D-STAR on the DM-32UV, tested through a hotspot
- A priority scan channel for each zone, with look-back during a call
- Spoken channel numbers in a choice of voices and languages
- A Last heard list on DMR and P25, and large talk group and unit names during P25 calls (DM-32UV)
- Programmable keys, and your own startup picture
- P25 transmit limited to the amateur bands; FRS, GMRS, MURS and marine power limits

**In the Codeplug Editor**

- Download from RadioReference (needs your own RadioReference Premium account), or import its CSV files
- Ready-made channel groups: FRS, GMRS, MURS, weather, marine, interoperability, amateur simplex and more
- DMR network talkgroup lists, P25 system building, and every radio menu setting

Full details by version: [ABOUT-JARFF.md](ABOUT-JARFF.md)

## The name

**J**ust **A**nother **R**adio **F**oundry **F**ork. If you're wondering about the giraffe, keep saying it.

## Install

Download this fork's package from [Releases](https://github.com/n5sdd/JARFF/releases) and unzip it. On Windows, start
**JARFF.exe**; for Mac and Linux see INSTALL.md. Use Chrome, Edge or Brave. The installer on radiofoundry.org does **not** install this fork.

## Help and community

[Report a problem](https://github.com/n5sdd/JARFF/issues/new/choose) · [JARFF on Facebook](https://www.facebook.com/groups/2487386668754968)

## Credits and license

This is an unofficial fork of **RadioFoundry**, which provides the radio foundation it is built on. Thank you to its
authors and contributors. This fork's features and screens differ from theirs, and it may not include their newest changes.
Please report problems with this fork [here](https://github.com/n5sdd/JARFF/issues), not to them.

MIT License: see [LICENSE](LICENSE), [AUTHORS](AUTHORS) and [CONTRIBUTORS](CONTRIBUTORS). Provided as is. You are
responsible for transmitting within your license.

AnyTone AT-D578UV and UVA images: This product includes baseband processor code developed by RadioFoundry
(https://radiofoundry.org).
