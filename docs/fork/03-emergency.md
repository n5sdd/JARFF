<!-- SPDX-License-Identifier: MIT -->

# Emergency and Service Channels

The fork is set up so a radio can listen to as much as possible and transmits only where its owner has said they may.

## What transmits where

| Channels | Transmit |
|---|---|
| Amateur bands (144-148, 222-225, 420-450 MHz) | When the channel allows it. Channels the Codeplug Editor adds transmit only after you give your amateur call sign and accept responsibility on its Radio tab |
| P25 outside the amateur bands | Never: the radio refuses ("P25: ham bands only") |
| FRS, MURS, marine | Only when you allow it in Add Channel Groups and accept the notice; at no more than each service's legal power |
| GMRS | As FRS, and only with your GMRS call sign (four letters and three digits) |
| NOAA weather, air band, CB, public safety interoperability | Never: receive only |

## Power limits

On FRS, GMRS, MURS and marine frequencies the radio keys at its highest power level within the service's limit,
whatever power the channel is set to: FRS 2 W (channels 8-14 0.5 W), GMRS 5 W on 1-7 and 0.5 W on 8-14, MURS 2 W,
marine 25 W (channels 13 and 67 1 W). Where none of a radio's levels is known to be within the limit (the DB25-D
PRO's levels have no measured watts), it keys at its lowest level, which may still be over it. The radios don't measure
their RF output.

## Licenses and certification

These are amateur radios: they are not FCC certified for FRS, GMRS, MURS or marine use, and transmitting there with
them may break FCC rules even within the power limits. In a real emergency, when life or property is at stake and
normal communication isn't available, FCC rules let an amateur station use any means of radio communication at its
disposal (47 CFR 97.403). Outside such an emergency the normal rules apply, and you alone are responsible for how you
use your radio: the Codeplug Editor asks you to accept that before every write to the radio.

## Broadcast FM

On the DM-32UV, Settings > Talk & listen > FM broadcast turns the broadcast FM receiver on or off, and Tools > FM radio
tunes it (the Codeplug Editor's Radio tab has the same switch).
