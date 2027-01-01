#!/bin/sh
# JARFF: the installer and the Codeplug Editor on this computer (jarff.py)
# It stops by itself a few seconds after the last page of the editor or installer is closed, and then closes this
# Terminal window (only this one). After an error the window stays open with the message.
cd "$(dirname "$0")/../../program" || exit 1
python3 jarff.py
rc=$?
if [ "$rc" -eq 0 ]; then
	T=$(tty)
	(sleep 1; osascript -e "tell application \"Terminal\" to close (every window whose tty of tab 1 is \"$T\")") >/dev/null 2>&1 &
fi
exit "$rc"
