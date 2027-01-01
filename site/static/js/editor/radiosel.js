// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// The radio the editor works for: the one connected, else the one picked on the Radio tab. The channel power choices
// on capped frequencies use its levels
import { radioOf } from "../codeplug/library.js";
let current = "dm32";
export const currentRadio = () => current;
export const setCurrentRadio = (r) => {
	if (radioOf(r)) current = r;
};
