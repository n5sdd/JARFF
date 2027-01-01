<!-- SPDX-License-Identifier: MIT -->
<!-- JARFF: questions about this fork, then the radio questions that apply to its three radios -->

## What does JARFF stand for?

Just Another Radio Foundry Fork. If you're wondering about the giraffe, keep saying the name.

## What do I need to run it?

On Windows, unzip the package to a folder of its own (not inside OneDrive or another synced folder) and double-click
JARFF.exe. Nothing else to install. On Mac or Linux, see INSTALL.md in the package. Use Chrome, Edge or Brave: they
can talk to the radio over USB and serial.

## Which radios are supported?

Tested on real radios: the Baofeng DM-32UV, the Baofeng DM-1701 (also sold as the Retevis RT84) and the Radioddity
DB25-D PRO. Tested in simulation only: AnyTone AT-D578UV and AT-D578UVA, Baofeng DM-1801 Pro, Baofeng DM-36, Radioddity
GD-88, TYT MD-380, TYT MD-9600, TYT MD-UV380 and Radtel RT-10. Feedback from owners of those radios is welcome on the
[GitHub issues page](https://github.com/n5sdd/JARFF/issues/new/choose). [The Radios](../../docs/fork/02-radios.md)
lists what each one has.

## Why are the channels I download from RadioReference receive only?

Until you allow it, what the editor adds never transmits. Amateur channels transmit once you give your amateur call
sign and accept the notice on the Radio tab. FRS, MURS and marine channels transmit only when you allow it in Add
Channel Groups, and GMRS also needs your GMRS call sign (Radio tab, or Add Channel Groups). Public safety, NOAA,
the air band and CB never transmit. [Emergency and Service Channels](../../docs/fork/03-emergency.md)

## The RadioReference download button is missing

It is there only when the program (JARFF.exe, or the launcher on Mac and Linux) serves the Codeplug Editor, since the
program holds the RadioReference key and talks to RadioReference for you. The HTML version has no download. You need a
RadioReference premium account.

## How do I add channels for more than one county?

In Download from RadioReference, look up the first place, tick what you want and choose Next: it adds those and keeps
the window open for the next ZIP code, city or county. Choose Add frequencies (or Close) when you are done.

## I don't know my county's or trunked system's RadioReference ID

You don't need it: look up by ZIP code, or by city and state. On the Systems tab, Download System from RadioReference
finds the trunked systems for a ZIP code or city the same way.

## Two channels have the same name

The radio shows 16 characters, so long names can end up the same. Channels the editor adds get a number when their
name is taken, like Name(2). For channels already there, the Problems tab has Fix duplicate channel names. You can
rename any of them on the Channels tab.

## How do I scan a P25 trunked system's talkgroups?

Use one trunked channel with an RX group list: the radio follows a call on any talkgroup in the list (up to 32 a
channel). Download System from RadioReference makes it that way. Zone scan itself skips trunked channels: a trunked
channel stays on its system's control channel, so put it on its own and it does the talkgroup scanning.

## How do I start dual watch?

Press the A/B key (on the DM-32UV, SK2 unless you changed it), or **\*** then **7** (the Dual watch quick tile). Press
A/B again to switch between A and B; hold it (or the quick tile) to stop the watch.

## The radio says "Write a codeplug from the CPS first"

The radio is still on the codeplug of the firmware it had before, which it can read but not change. Write a codeplug
from the Codeplug Editor (Write to Radio); after that, changes made on the radio save, and My radio shows the DMR ID,
name and boot lines from the editor. The YSF RID is made from the radio's chip and can't be set.

## P25 won't transmit

P25 transmits only in the amateur bands (144-148, 222-225, 420-450 MHz). Everywhere else it is receive only, and the
radio says "P25: ham bands only".

## FRS, GMRS or marine transmits at low power

On those frequencies the radio keys at the highest power level within the service's limit, whatever the channel says.
The DB25-D PRO's levels have no measured watts, so it keys at its lowest level there.

## Can I listen to CB or broadcast FM?

On the DM-32UV: CB (27 MHz) is received in AM, receive only, and Add Channel Groups has the 40 channels. Broadcast FM is
Tools > FM radio, turned on in Settings > Talk & listen > FM broadcast. The DM-1701 and DB25-D PRO have neither.

## How do I change the look?

Settings > Display > Theme picks one of nine color themes, and Settings > Display > Screen style switches between the
Classic style and RadioFoundry's Standard one.

## What do the programmable keys do if I don't set them?

They start filled in with a ready-made set: monitor, A/B and dual watch, zones, power, scan, and emergency on a hold.
The radio's own default job is shown beside each key, and every key is written with the codeplug, so the radio always
gets a setting for each one.

## Does the radio decode NOAA weather alerts (SAME)?

Not yet. NOAA weather channels can be added with Add Channel Groups and listened to, but the firmware doesn't watch for
the alert tone or decode SAME messages.

## The installer doesn't find my radio

The radio isn't in its bootloader, or the USB cable is charge-only. Turn the radio off, hold its bootloader keys and turn it on; the screen stays dark. Try another cable or USB port. On Windows the bootloader may need its driver. [More](../../docs/user/20-troubleshooting.md#installing)

## When I program the radio, the serial port chooser doesn't open or doesn't list my radio

- Close every other program that may have the port open: a CPS, qdmr, a hotspot host, another browser tab.
- Check that the computer lists the port as a serial port (on Windows, in Device Manager).
- A radio in USB network mode isn't listed. Use **Switch the radio to USB serial** on the page: it puts the radio in
  serial mode until it restarts.
- Cables with FTDI, CP210x and genuine Prolific chips work best. CH340 cables can be unreliable for backups and
  installs, and the installer warns about them. The Prolific Windows driver disables counterfeit chips, and many
  cables sold online for these radios have them.

[More](../../docs/user/20-troubleshooting.md#everyday-use)

## The screen stays dark after installing

The radio is still in its bootloader. Turn it off and on again without holding any key. [More](../../docs/user/20-troubleshooting.md#installing)

## The radio is stuck in update mode

Choose Radio Stuck in Update Mode in the web installer and pick the radio. It restarts the radio or says what to do. If nothing answers, take the battery out for a few seconds. [More](../../docs/user/02-installing.md#if-something-goes-wrong)

## If I don't like JARFF, can I go back?

Yes. The installer backs up your radio and its original codeplug when it installs, and Restore puts the original firmware back from the manufacturer's firmware file. Keep a copy of that file. The firmware never erases the factory bootloader, so as a last resort you can always start the bootloader by hand and load the factory firmware. [More](../../docs/user/02-installing.md#going-back-to-the-stock-firmware)

## How do I get to the VFO?

Three ways: Menu, 4 (Zones), where the VFO is the first row; a side key set to VFO/Channel in Settings > Keys (or the VFO/MR key where the radio has one); or * then 4 (To VFO) on a channel, which copies the channel into the VFO. [More](../../docs/user/07-channels-zones-vfo.md#the-vfo)

## DMR calls show, but there is no audio

The screen says “No codec: voice off”: the radio has no usable codec. Install again with the stock firmware file for your radio. [More](../../docs/user/02-installing.md#no-codec-no-codec-voice-off)

## My settings go back to the defaults

The radio found another firmware's data where RadioFoundry keeps its settings, and doesn't erase it on its own. [More](../../docs/user/20-troubleshooting.md#settings-are-not-kept)

## The radio restarted by itself

Look at Settings > Advanced > Crash log, and include its lines in your report together with the support info. [More](../../docs/user/17-settings.md#crash-log)
