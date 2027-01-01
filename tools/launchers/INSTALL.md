# Installing JARFF {VERSION}

Versions: Until the release candidate, every version starts with v0: a large change takes the next middle number (v0.2, v0.3), a small one the next last number (v0.2.8, v0.2.9); from the release candidate on, a large change takes the next whole number (v1, v2) and a small one a decimal (v0.6, v0.7). This is {VERSION};
`about/ABOUT-JARFF.md` lists what each version changed. Every page's footer shows the version you have open.

Updating from an earlier version: close the browser tabs of the old one first. A page left open keeps the old version
running; this launcher won't open it, but the old tab would still show the old version.

This is a pre-release. Before you install, back up each radio's stock
firmware, codeplug and calibration with the installer's **Back Up**, and keep your stock firmware file.

## Radios

| Tested on a real radio | Simulation tested only |
|---|---|
| Baofeng DM-32UV, Baofeng DM-1701 (Retevis RT84), Radioddity DB25-D Pro | AnyTone AT-D578UV and AT-D578UVA, Baofeng DM-1801 Pro, Baofeng DM-36, Radioddity GD-88, TYT MD-380, TYT MD-9600, TYT MD-UV380, Radtel RT-10 |

The radios in the second column have never run this firmware. Keep a full backup and your stock firmware file.
[Tester feedback is welcome](https://github.com/n5sdd/JARFF/issues/new/choose).

Some radios have less memory, so a few features are left out on them:

| Radio | Left out or reduced |
|---|---|
| AT-D578UV | APRS over FM audio; scan priority and channel memory cover 8 zones; Last heard keeps 8 calls |
| AT-D578UVA | Scan priority and channel memory cover 8 zones; Last heard keeps 8 calls |
| GD-88 | Zone sharing; scan priority and channel memory cover 8 zones; Last heard keeps 8 calls |
| MD-9600 | Zone sharing; the diagnostics screen |
| MD-UV380 | Zone sharing |

## Quick start

1. Unzip the whole package into a folder of its own.
2. **Windows:** double-click **`JARFF.exe`**. There is nothing else to install. The Codeplug
   Editor opens, and the program closes by itself after you close its last page. With Chrome, Edge or Brave as your
   default browser, it opens in its own window with no address bar. Use **Chrome, Edge or Brave**: they can talk to the
   radio over USB and serial. If another browser opens, copy the address into one of them.

   **Mac and Linux:** install Python 3, then use `launchers/`.

3. **Install the firmware:** choose **Install** in the page's menu, pick your radio, and choose the **{VERSION}**
   firmware it offers (already in this package). It backs up the radio first and takes the DMR voice codec from the
   radio or your stock firmware file.
4. **Program the radio:** **Codeplug** in the menu: Read from Radio, edit, Write to Radio.
   - Radio tab: your amateur call sign and transmit acknowledgment, every menu setting, the programmable keys, and the
     startup picture.
   - Channels tab: **Download from RadioReference** (premium login; it can be remembered), **Import RadioReference**
     (CSV files), **Add Channel Groups**.
   - Contacts tab: **Add DMR Talkgroups** (BrandMeister, TGIF, FreeDMR, DMR+, or your own list).
   - Systems tab: find the trunked systems for a ZIP code or city on RadioReference and build a P25 system, or use its
     site and talkgroup CSVs.

## The Windows warning

The program isn't code-signed, so Windows may say **Windows protected your PC** the first time. To avoid this, before
you unzip, right-click the downloaded .zip file, select **Properties**, tick **Unblock**, then select **OK**. If you
have already unzipped the package, select **More info**, then **Run anyway**. Some antivirus programs also flag new
unsigned programs. Download the package only from the project's GitHub releases page, and check the file against the
checksum published there.

RadioReference download works with your own RadioReference premium login. The package carries the application key in
`program/radioreference.key`, scrambled; before first use you accept terms for it. Don't extract or reuse the key.

## What's in this folder

| File or folder | What |
|---|---|
| `JARFF.exe` | Windows: the Codeplug Editor, installer and manual in one program |
| `INSTALL.md` | This file |
| `HTML version - no RadioReference/` | For those who don't use RadioReference: the editor and installer as two web pages that open straight from disk (a `file:///` address), in English, without RadioReference download or FCC lookups. No program to run. Keep the two files together |
| `program/` | What the Mac and Linux starters run: `jarff.py` and `site.zip` |
| `firmware/` | One image per radio, named for it, and `SHA256SUMS.txt` |
| `launchers/` | `jarff.desktop` (Linux) and `launchers-with-a-window/` (Mac and Linux, with a console window) |
| `about/` | What each version changed (`ABOUT-JARFF.md`), the authors and the license |
| `screens/` | Simulator pictures of the screens and themes |
| `source/` | The changes as one diff against RadioFoundry 841a760, and the full source tree (submodules not included) |

Keep the folders where they are: the Mac and Linux starters find the program in `program/`.

The images don't include the DMR voice codec, as with every RadioFoundry build. The installer either keeps the codec
already in your radio or takes it from your stock firmware file.

## Install with rfoundry (DM-32UV and DM-1701)

The command-line tool `rfoundry` also installs images. Run it from `tools/rfoundry` in the source.

| Radio | Command |
|---|---|
| DM-32UV | `rfoundry flash firmware/JARFF-{VERSION}-dm32.bin --board dm32 --stock STOCK.bin` |
| DM-1701 | `rfoundry flash firmware/JARFF-{VERSION}-dm1701.bin --board dm1701 --stock STOCK.bin` |

Add `--dry-run` first to see what would be written without touching the radio. `STOCK.bin` is the radio's original
Baofeng firmware file, which supplies the DMR voice codec; rfoundry names the stock files it accepts if you give it
the wrong one. The DM-32UV needs a USB-serial programming cable.

## After the first start

The radio starts in the Classic style with the Dark theme. To change the look, open **Settings > Display**:

| Row | Choices |
|---|---|
| Theme | Dark, Light, High contrast, Night (red), Navy, Amber, Tactical, Ocean, Slate |
| Screen style | Classic (the Ham-Rx-like layout) or Standard (RadioFoundry's original) |

Select OK on a row to see its options with check boxes. Select OK again to choose one, or Return to leave the setting
as it was.

## Emergency features

| Feature | Where | What it does |
|---|---|---|
| FM broadcast | **Settings > Talk & listen > FM broadcast**, **Tools > FM radio**, and General in the Codeplug Editor | Turns broadcast FM (65-108 MHz) on or off. Tools > FM radio jumps to the last station (88.1 MHz the first time). DM-32UV only |
| P25 | Any P25 channel or trunked system | Transmits only in 144-148, 222-225 and 420-450 MHz. Receive only elsewhere. Phase 2 is receive only |
| FRS, GMRS, MURS, marine | Any channel in those services | The radio drops to its highest power level within each service's legal limit, or its lowest level where none is known to fit (DB25-D), whatever power the channel is set to. Output isn't measured and may still exceed the limit |
| Responsibility notice | Codeplug Editor > Write to Radio | Shown before every write. Tick that you accept responsibility to enable Write |
| FRS, GMRS, MURS, marine transmit | Codeplug Editor > Channels > Add Channel Groups | Receive only unless you tick the notice accepting responsibility. GMRS also needs your GMRS call sign |

The FCC also requires a radio used on FRS, GMRS, MURS or marine channels to be certified for that service. These
radios are amateur radios: check yours before transmitting outside the amateur bands.

## Settings and keys from the Codeplug Editor

The Radio tab in this fork's Codeplug Editor has every row of the radio's Settings menu and the programmable keys (press
and long press). Pick a value, or leave it Not set to keep the radio's own. The values go to the radio with Write to
Radio. You can still change any of them on the radio, and the last change wins.

## The Codeplug Editor additions

The RadioReference download and import, Add Channel Groups, the radio menu settings and keys, and the transmit
notices are in this package's editor (the program above). The editor on radiofoundry.org doesn't have them.

## Going back

Flash an official RadioFoundry release the same way, or put the factory firmware back: **Restore** in the installer's
menu, with your backup or your radio's stock firmware file from the manufacturer. No copy? **Download it for me**
on that page (and wherever the installer asks for the stock file) fetches it from the manufacturer's download page
(the DM-1701's from a community archive, as the makers no longer post it), and **Get your stock firmware** opens
that page. Upstream
RadioFoundry reads the themes added here as Dark, so no factory reset is needed.
