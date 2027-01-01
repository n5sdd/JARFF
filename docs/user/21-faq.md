<!-- SPDX-License-Identifier: MIT -->

# FAQ

## About JARFF

**What is it?**

Firmware and programming software for DMR radios, built on RadioFoundry. It adds a Classic screen style, color themes,
spoken channel names, more scan and dual watch options, and a Codeplug Editor with RadioReference downloads.

**Which radios does it run on?**

Tested on real radios: Baofeng DM-32UV, Baofeng DM-1701 (Retevis RT84) and Radioddity DB25-D PRO. Simulation tested
only: AnyTone AT-D578UV and AT-D578UVA, Baofeng DM-1801 Pro, Baofeng DM-36, Radioddity GD-88, TYT MD-380, TYT MD-9600,
TYT MD-UV380 and Radtel RT-10. [The Radios](../fork/02-radios.md) lists what each one has.

**I have a radio marked "Simulation tested only". Can I help?**

Yes, and thank you. Back up the radio and keep your stock firmware file first. Then
[send your feedback on GitHub](https://github.com/n5sdd/JARFF/issues/new/choose), whether everything worked or not. Name the radio and the version.

**Is it free?**

Yes. It is not sold, and it is MIT licensed.

## Installing and programming

**What do I need to run the software?**

On Windows, double-click **JARFF.exe**. Nothing else needs installing. With Chrome, Edge or Brave as your default
browser, the program opens in its own window with no address bar, and keeps the codeplugs saved in that browser. Use
Chrome, Edge or Brave, which can talk to the radio. On a Mac or Linux, use the files in `launchers/`.

**Can I choose which features go on the radio?**

Not in the installer. Each radio gets one build with every feature that fits. Turn features on or off on the radio or in
the Codeplug Editor. The MD-380 asks for its band and the MD-UV380 for its power rating, because each needs its own
firmware.

**How do I see only my radio in this manual?**

Choose the radio under **Your radio** at the side of any manual page. The radio chosen in the installer is filled in for
you. [Radio Reference](23-radios.md) then shows that radio's chapter.

**Is my codeplug kept when I install a new version?**

The editor keeps the codeplug you are working on in your browser, on your computer. Save a codeplug file as well before
you install a new version or clear your browser's data.

**The editor says my codeplug "made this page stop". What now?**

The codeplug is still there. Select **Open It Again**. If the page stops again, select **Save It as a File** and attach
the file to a report.

**Do I need a RadioReference account?**

Only for downloads from RadioReference, which need your own premium account. CSV files downloaded from RadioReference
can be imported too.

**Writing a codeplug fails with "The radio refused to write the codeplug". What now?**

If the radio came straight from its original firmware, choose **Write to Radio** again. The editor offers **Prepare
Radio**, which erases the original firmware's data from the area where settings are kept.

**Why isn't the DMR voice codec included?**

The AMBE+2 codec is DVSI's and can't be distributed. Your radio already has it in its stock firmware. The installer
keeps it, or takes it from your radio's stock firmware file on your own computer.

**Will it damage my radio?**

Installing does not write the bootloader or the factory calibration, so you can go back to stock
([Installing](02-installing.md#going-back-to-the-stock-firmware)). Keep a backup, and transmit only where you are
licensed to.

**Can I use a phone?**

Android, yes: open the files in `HTML version - no RadioReference/` with Chrome, and plug the cable in through a USB OTG adapter. Keep the
screen on while the radio is connected. iPhone and iPad: no, iOS can't talk to the radio.

## On the radio

**Is basic privacy secure?**

No. It scrambles voice with a fixed key and keeps out casual listeners only.

**The radio restarted by itself. How do I report it?**

Open **Settings > Advanced > Crash log** and take a photo of the screen. Select **Report on GitHub** to see the address,
or [open a report](https://github.com/n5sdd/JARFF/issues/new/choose) and attach the photo. Say what the radio was doing.

**Why does the scan not go faster at speed 9 or 10?**

While you watch the Home screen, the scan waits for each channel to be drawn. With the screen off or in a menu, the scan
runs at the full speed of the setting. The faster speeds shorten the time on FM channels only. A digital channel keeps
the time the radio needs to hear a call, and a P25 trunked channel takes one to two seconds, while the radio listens to
its control channel.

**Which channel does the radio go to when I stop a scan?**

The channel the scan started on. To stay where the scan is, press **#** and choose **Stay here**.

**How do I make the radio say the channel number?**

In the Codeplug Editor, open the **Radio Menu** tab and pick a voice under **Channel voice**, at the top. Write the
codeplug to the radio, then turn on **Voice prompts** in the radio's Sound settings.

**Can I scan without the channels flashing by?**

Yes. Set **Settings > Talk & listen > Scan screen** to **Word only**. Home shows the word **SCANNING** until a signal
stops the scan, then shows that channel. The scan is also faster, because the screen is not drawn for each channel.

## Reporting and community

**How do I report a problem or ask for a feature?**

[Open an issue on GitHub](https://github.com/n5sdd/JARFF/issues/new/choose). The software sends nothing by itself. In the installer or editor, **Report a Problem**
saves a report file you can attach. A codeplug holds your call sign, DMR ID and contacts, so it is left out unless you
tick the box.

**Is there a community?**

[JARFF on Facebook](https://www.facebook.com/groups/2487386668754968).

**Can I use the code in my own project?**

Yes, under the MIT License: keep the copyright and license notices. See [FORKING](../../FORKING.md).
