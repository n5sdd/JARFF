<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 Stephen Davidson -->

# JARFF

Version **v1.0 RC1**.

This fork of RadioFoundry keeps all of RadioFoundry's radio
functions (FM, DMR, APRS, GPS, hotspot, P25/NXDN/YSF where a radio supports them) and changes how the screens look.
It adds a channel-first **Classic** screen style, nine selectable color themes, and, in the web Codeplug Editor,
RadioReference import and ready-made channel groups.

RadioFoundry is MIT licensed. Its `LICENSE`, `AUTHORS`, `CONTRIBUTORS` and every copyright line are kept, as
[FORKING.md](FORKING.md) asks.

## What changed

| Area | Change |
|---|---|
| Home (Classic style) | Tag row (M or V, mode, width, offset direction, power), the channel name large and centered, the frequency larger beside an A/B tag with its last two digits small, a cyan line showing where PTT goes (TX frequency or talk target), the zone and channel number, and tones or slot and color code |
| Signal meter | The −130 to −70 dBm meter is on Home in every mode (DMR and P25 included) and in dual watch, above the soft keys. While transmitting it shows the radio's power levels instead, lit in red to the level it keys at (held to a service's limit); the radios don't measure their RF output, so it is the level set, not a reading. Nothing is shown twice: the mode is in the status bar only, the power on the tag row only |
| Talk timer | While transmitting, Home shows how long you've been talking and what's left of the time-out ("TX 0:12  2:47 left"), in place of the slot and color code (or tones) on the DM-32UV and of the zone line on the 160-wide screens |
| Programmable keys | DM-32UV: SK1, SK2, P1, P2, Up and Down (P1, P2, Up and Down act on Home only; arrows in menus). DM-1701: SK1, SK2, SK3, P1, P2. DB25-D Pro: P1 to P3, TONE and the mic's P4 to P7. All set on the radio (Settings > Keys) or in the Codeplug Editor's Radio tab |
| Channel numbers | Home and dual watch number a zone's channels 1, 2, 3… by their place in the zone, not by the channel list's numbers |
| Calls on Home | One line under the frequency shows who is talking and to whom, in green: DMR "user ›TG n name", P25 "ID unit ›TG n", NXDN and YSF the same way. Home stays up during a call instead of switching to the call screen. Conventional P25 channels show their NAC |
| P25 transmit | P25 (conventional and trunked) transmits only in the amateur bands: 144-148, 222-225 and 420-450 MHz. Anywhere else it is receive only, and PTT shows "P25: ham bands only". Phase 2 is receive only everywhere: these radios can't transmit Phase 2 |
| FRS, GMRS, MURS, marine power | The radio holds each service's legal power whatever the channel says: FRS 2 W (channels 8-14 0.5 W), GMRS 5 W on 1-7 and 0.5 W on 8-14, MURS 2 W, marine 25 W (channels 13 and 67 1 W). It transmits at its highest level within the limit, or at its lowest level when none is known to be within it (the DB25-D's levels have no measured watts), which may still be over the limit |
| FM broadcast | **Settings > Talk & listen > FM broadcast** turns broadcast FM (65-108 MHz) on or off, and **Tools > FM radio** jumps to it. The Codeplug Editor has the same switch under General. DM-32UV only: it is the only one of the three with a working broadcast receiver. No radio here receives AM broadcast |
| Dual watch (Classic style) | A over B, each pane with its tag, name, large frequency, talk target or zone, and slot. The selected pane is in full color with a blue tag and is the only one PTT transmits on; the other is dimmed. A call on either pane turns its tag and caller green. The DM-32UV has one receiver, so dual watch switches between A and B rapidly, as the factory firmware does |
| Soft keys | The bottom row has no gray band: one key name on the left, one on the right, Back shown as Return, and the mode in the center on Home |
| Menus | Option rows open a picker with check boxes. Select OK to choose, or Return to leave the value unchanged |
| Themes | Dark, Light, High contrast, Night (red), Navy, Amber, Tactical, Ocean, Slate |
| Settings | **Settings > Display > Theme** and **Settings > Display > Screen style** (Classic or Standard) |
| Codeplug Editor: Import RadioReference | On the Channels tab. Reads a RadioReference.com CSV download (premium subscribers can download these). Pick the radio first. A frequency list adds FM, narrow FM, DMR (with color code), P25 conventional (with NAC) and, on the DM-32UV, air band AM channels, receive only, in zones named after their category. Amateur rows can be allowed to transmit, but only when their transmit frequency is in an amateur band. A talkgroup list adds group contacts, leaving encrypted ones out. Rows outside the radio's bands, and modes the radios don't use, are counted and listed |
| Codeplug Editor: Add Channel Groups | On the Channels tab. Pick the radio (the connected one is chosen for you). Adds FRS, GMRS (with repeater pairs), MURS, NOAA weather, marine VHF, the air band (DM-32UV), public safety interoperability and amateur simplex groups, each as a zone. FRS, GMRS, MURS and marine are receive only unless the user ticks the notice accepting responsibility for transmitting on them; then FRS, MURS and marine transmit at the radio's highest power level within each service's limit (the lowest level where none is known to fit, as on the DB25-D), and GMRS also needs a GMRS call sign (four letters and three digits). NOAA, air band and interoperability are receive only. CB is receive only on the DM-32UV and unavailable on the other two |
| Launcher | `tools/jarff.py` (in the package as `jarff.py`, with start scripts): serves the built site, the web installer and Codeplug Editor with this firmware built in, on localhost, and relays the editor's RadioReference requests to the RadioReference web service with your application key from `radioreference.key` (never in the source or a package) and the user's premium login |
| Codeplug Editor: Download from RadioReference | On the Channels tab when the launcher serves the editor: a county by ZIP code or county ID, its agencies to tick (channels after yours, no zones, nothing added twice; a channel with no alpha tag is named by its call sign); its trunked systems each open a talkgroup picker, and a P25 system can be built in Systems with its sites' control channels and a trunked channel per picked talkgroup. The login can be remembered on that computer (the launcher keeps it in the user's own folder) |
| Codeplug Editor: Systems | RadioReference System (by its ID) and RadioReference Site File (a site CSV, with its talkgroup CSV) build a P25 system the same way |
| Codeplug Editor: Contacts | Add Network Talkgroups: BrandMeister's or TGIF's talkgroup list (or a list file of your own), searched and picked. The same talkgroup number from different systems is kept; the same number and name isn't added twice |
| Codeplug Editor: amateur transmit | Radio tab: your amateur call sign (its form checked; a US license looked up at the FCC's records through callook.info) and an acknowledgment that you hold a license and accept responsibility. Until both are given, what the editor adds is receive only on the amateur bands too |
| Site theme | The whole site (installer, editor, manual) in the radios' Navy colors, branded JARFF by N5SDD, and listing only the three radios |
| Launchers | Windows: JARFF.exe (`tools/winapp`, nothing else to install). Mac and Linux: the Python helper `tools/jarff.py`. Both open the editor in the default browser with no window of their own and stop a little after the last page closes. A second start opens the editor in the one already running |
| Codeplug Editor: zones | A zone's channels are listed and numbered by their place in the zone (1 up), as the radio shows them. **Renumber channels in zone order** on the Zones tab renumbers the channel list to match |
| Codeplug Editor: radio menu and keys | The Radio tab has every setting in the radio's own Settings menu (Sound, Display, Talk & listen, Location, Connections, Power saving, Keys, Key lock, Advanced) and a table of the radio's programmable keys, press and long press, by their names on each radio. Not set leaves the radio's own setting. The radio can still change any of them, and the last change wins (`docs/spec/codeplug-settings.md` 3.4) |
| DM-1701 flash | Over-the-air zone and channel sharing is left out of the DM-1701 to make room (about 16.8 KB); the DM-32UV and DB25-D keep it |
| Codeplug Editor: P25 check | A P25 channel set to transmit outside the amateur bands is flagged |
| Codeplug Editor: responsibility notice | Every Write to Radio shows a notice first: the firmware is provided as is, the radio isn't FCC certified outside the amateur bands, power may exceed a service's limit, the 47 CFR 97.403 emergency provision, and that the user alone is responsible and releases the developers. Write stays disabled until the user ticks that they accept |

A new radio, or one coming from factory settings, starts in the Classic style with the Dark theme. A radio
upgraded from RadioFoundry keeps its theme and switches to the Classic style. Select **Screen style > Standard** to
get RadioFoundry's original layout back.

## Storage

The theme and style use the settings record's spare byte at offset 407 (`ui_look`, previously `reserved11`).
Upstream RadioFoundry firmware reads a theme added by this fork as Dark, so the radio can go back to upstream
firmware without a factory reset. See [docs/spec/settings-store.md](docs/spec/settings-store.md).

## Code

| File | What |
|---|---|
| `core/ui/ui_screens.c` | Theme table, the Classic Home (`draw_home_classic`, `classic_info_text`), Classic dual watch (`classic_draw_home_dual`), soft keys, check boxes |
| `core/ui/ui_menus.c` | Theme and Screen style rows, the option picker (`SCR_OPTPICK`) |
| `core/settings/settings.h` | `ui_look` and its accessors (bit 6: FM broadcast off) |
| `core/ui/ui_menus.c`, `core/ui/ui_svc_storage.c` | The Settings rows as codeplug keys 0x1E00 + id (`ui_menu_key_*`, `ui_svc_menu_keys_poll`) |
| `tests/host/uiSim.c --catalog`, `tools/menu_catalog.py`, `site/static/js/codeplug/menu_catalog.js` | The editor's copy of the Settings menu, generated from the firmware |
| `core/radio/radio_service.h` | FRS, GMRS, MURS and marine power limits |
| `core/radio/radio_bands.h`, `core/radio/radio_sm.c` | P25 transmit in the amateur bands only, and the power limits at PTT |
| `core/radio/radio_bcast.c`, `core/ui/ui_svc_storage.c` | The FM broadcast switch and its codeplug key 0x000A |
| `tests/host/uiFlowTest.c` | Flows for the picker, Return and the centered Home |
| `tests/host/sim/ui_sim.c` | `style:` and the new `theme:` names for simulator scripts |
| `site/static/js/codeplug/radioref.js` | RadioReference CSV import |
| `site/static/js/codeplug/library.js` | The channel groups |
| `site/static/js/editor/rrpart.js` | The two Channels tab buttons and their dialogs |
| `site/tests/radioref.test.mjs` | Tests for the import and the groups |

Render any screen on a PC with the simulator, for example:

```
make -C tests/host uiSim
tests/host/uiSim --geom 240x320i10x5 --script "style:classic theme:navy" --out home.png
```

## Status

Tested on real radios: DM-32UV, DM-1701 and DB25-D Pro. Every other radio is simulation tested only;
[tester feedback is welcome](https://github.com/n5sdd/JARFF/issues/new/choose). Back up each radio and keep its stock firmware file before installing.
