// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// The editor's remembered choices (a sort order...). The launcher keeps them in a file on the computer
// (~/.rfclassic/prefs.json, jarff.py), so they hold when the browser closes, when the launcher picks another port,
// and across new versions of the package; this browser keeps a copy, the only one without the launcher
const KEY = "rfc.prefs";
let cache = {};
try {
	cache = JSON.parse(localStorage.getItem(KEY) || "{}") || {};
} catch {
	cache = {};
}

// Once at start: the launcher's file, over this browser's copy
export async function loadPrefs() {
	try {
		const r = await fetch("/__rfc/prefs", { cache: "no-store" });
		if (r.ok) {
			const j = await r.json();
			if (j && typeof j === "object") cache = { ...cache, ...j };
			localStorage.setItem(KEY, JSON.stringify(cache));
		}
	} catch {
		/* no launcher */
	}
}

export const getPref = (k, def) => (k in cache ? cache[k] : def);

export function setPref(k, v) {
	cache[k] = v;
	try {
		localStorage.setItem(KEY, JSON.stringify(cache));
	} catch {
		/* storage off */
	}
	fetch("/__rfc/prefs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [k]: v }) }).catch(() => {});
}
