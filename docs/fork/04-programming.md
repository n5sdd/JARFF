<!-- SPDX-License-Identifier: MIT -->

# Programming with the Codeplug Editor

The fork's Codeplug Editor runs on your computer: on Windows, double-click `JARFF.exe` in the
package; on a Mac or Linux, use `launchers/`. It opens in your default browser; use Chrome or Edge, which
talk to the radio over USB and serial. Read from Radio, edit, Write to Radio.

## Radio tab

- **Amateur radio transmit**: your call sign (its form checked; Check license looks up a US license in the FCC's
  records through callook.info) and the acknowledgment that lets added amateur channels transmit.
- **Radio menu settings**: every setting of the radio's own Settings menu, grouped as on the radio. Not set leaves the
  radio's setting as it is; you can still change any of them on the radio, and the last change wins.
- **GMRS license**: your GMRS call sign and the acknowledgment that lets GMRS channels transmit. Optional: leave it
  empty and Add Channel Groups asks for it, then fills it in here. Check license looks the call sign up first in the FCC's
  Current Licenses by Callsign report (fjallfoss.fcc.gov, through the program): a GMRS [ZA] listing there is an active
  license. Then in the FCC's License View records through the program; if the FCC turns that away, in RadioReference's copy of the FCC license
  database (through the program, with the RadioReference login saved by Remember in a RadioReference download);
  then from the browser itself. If none answers, the message says why, and **Confirm by hand** takes the
  administrator code: GMRS can then transmit as if the license were found. Confirm by hand is offered too when the
  record found doesn't say GMRS (the message shows what it lists) or no license is found. GMRS transmit stays off until the license
  is found active or confirmed.
- **Startup picture**: a picture of your own on the startup screen in place of the N5SDD mark. Pick the radio
  (the list shows each screen's size; radios with a black and white screen, or none, take no
  picture), choose any picture the browser opens, and
  choose Fill the screen (edges cropped) or Whole picture (bands at the sides, in the band color). The editor brings
  it down to the 14 colors the screen can show (Smooth shading spreads the difference, for photos), shows it as the
  radio will, and writes it with the codeplug. Show the boot text lines and the version puts the Boot Text lines and
  the firmware version on a band along its bottom; the picture is then made to the room above the band, so the text
  covers none of it (it is made again when a boot line is added or removed). Show the radio and version line, under it, can be turned off: the
  picture then takes that room too (with no boot lines either, the whole screen). The picture fits itself to the radio:
  the radio read from, the one picked, or, at Write to Radio, the one on the cable, so a codeplug made for the DM-32UV
  writes a picture fitted to a DM-1701. Remove picture brings the N5SDD screen back. The picture is kept
  in the codeplug's custom data area (`docs/spec/open-firmware-cps.md` 7.4), so it travels in a saved codeplug file.
- The settings groups open one at a time and stay open while you change them.

## D-STAR (DM-32UV)

Checked on air through a WPSD / Pi-Star hotspot both ways: transmit to a reflector and its calls back.

A channel's mode can be **DSTR** (D-STAR). Its fields: **UR** (CQCQCQ for everyone, a call sign, or a gateway command),
**RPT1** (the hotspot or repeater: its call sign with the module letter in the 8th place, `W1XYZ  B`; type `W1XYZ B`
and the editor pads it; a Pi-Star hotspot's module is B unless you changed it), **RPT2** (its gateway: `W1XYZ  G`,
needed for reflectors; both empty only radio to radio: hotspots and repeaters ignore a call without them, and the
Problems tab says so), and **Calls played** (every call, or CQ and calls to you). On the Radio tab, the D-STAR settings take your call
sign (**MY**; without it the radio receives D-STAR and won't transmit), its suffix and the text message. Radio to radio and
through a D-STAR repeater have not been tried: report what you hear.

## Programmable Keys tab

Each of the radio's keys is a card, by its name on that radio. Press and Long press show every job the key can take as
tiles, grouped (Basic, Listening, Zones & channels, Scan, Talking, Other); the one in use is highlighted and named
beside the heading. They start filled in with a ready-made set (monitor, A/B and dual watch, zones, power, scan, and
emergency on a hold), the radio's own default job is shown on each card, and every key is written to the radio.
**Radio default** on a card puts that key back; **All keys to the radio's defaults** does them all.

Channel up / Channel down step the channel (the VFO: a step) from any screen. Volume up / Volume down change the
volume a step and show its bar; they work on a radio without a volume knob. On a radio with a knob they
only say to use the knob.

## Channels tab

- 15 channels a page: the arrows above and below the list go to the next, previous, first and last page, and **Per
  page** picks 15 (the fewest), 25, 50, 100 or All (kept in this browser). Filter and sort work on the whole list; a channel moved to
  another number brings you to its page.
- **Undo** (naming what it takes back) and **Revert All** (back to how the codeplug was opened or read) are on every
  tab, not only this one.
- **Download from RadioReference** (premium subscription; your login can be remembered on that computer): a county by
  ZIP code, by city and state (or a state's county list), or by county ID, its agencies to tick. The arrow ▸ beside an agency (or one of its groups) opens its channels right there, as
  RadioReference's table (Frequency, License, Type, Tone, Alpha Tag, Description, Mode, Tag), none checked: check the
  ones you want, a click anywhere on a row checks it, and the agency's box checks all of them (a dash shows some). An
  agency ticked without opening it adds all its channels. **Next** adds what is ticked and keeps the window open for another place. Channels come after yours, receive only unless amateur transmit allows
  them, with no zones (make your own) and nothing added twice. A channel without an alpha tag is named by its call
  sign. Each trunked system opens a talkgroup picker.
- **Import RadioReference**: the same from RadioReference's CSV downloads (frequencies, talkgroups, trunked system
  sites).
- **Add Channel Groups**: FRS, GMRS, MURS, NOAA weather, marine, air band and CB (DM-32UV, AM receive), public safety
  interoperability and amateur simplex, each as a zone.
- A channel added with a name another channel has gets a number, Name(2); the Problems tab's **Fix duplicate channel
  names** does the same for those already there.

## Zones tab

A zone's channels are numbered 1, 2, 3… by their place in the zone, as the radio shows them. **Renumber channels in
zone order** renumbers the channel list to match.

## Contacts tab

**Add DMR Talkgroups**: BrandMeister's or TGIF's talkgroup list, or a list file of your own; search and tick,
sorted Popular first, as listed, by number or by name. The
same talkgroup number from different systems is kept; the same number and name isn't added twice.

## Systems tab

**Download System from RadioReference** finds the trunked systems for a ZIP code, city and state, or county (no system
ID needed; there is a field for it if you know it), or use the system's site and talkgroup CSV files. For a P25 system: the sites and their
control channels in Systems, the talkgroups you pick as contacts, and a trunked channel for each. It is added listen
only.

## DMR ID Database tab

RadioID.net's users (by region, or its whole user file) loaded into the radio, so it shows each caller's call sign and
name.
