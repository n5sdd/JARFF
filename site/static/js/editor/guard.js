// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// The editor's administrator code: turning RX Only off on a channel outside the amateur bands (the channel groups' FRS,
// GMRS, MURS, marine, NOAA, public safety, a RadioReference download) asks for it, once a session. Only its SHA-256 is
// here. It keeps the casual user from a one-click way to transmit where the editor made a channel receive only; it is
// a deterrent, not security: anyone who can change this page's code can get past it. The radio's own limits (P25 off
// the amateur bands, the service power caps) hold whatever the codeplug says
const CODE_SHA256 = "7a7f04c0aa384e6ed4890273c07683c942e373f23e78e39e9418f9792e9a798d";
let unlocked = false;
let prompt = null;

export const adminUnlocked = () => unlocked;
export const setAdminPrompt = (fn) => (prompt = fn);
// Something to do once the code is given (the GMRS license confirmed by hand): at once when it was given already,
// else after the prompt takes it (JARFF v0.2.8)
let waiting = [];
export function withAdmin(fn) {
	if (unlocked) return fn();
	waiting.push(fn);
	prompt?.();
}

// The master reset code (its SHA-256 only). Three wrong administrator codes lock the code; only the master reset code
// lets it be tried again. Three wrong master codes lock that out for a time growing with each lock-out, up to 23 h
// 59 min. The launcher keeps the count in a file on the computer (jarff.py admin_check), so clearing the browser
// or using another one gives no fresh tries; without the launcher (a saved page) this browser keeps it
const MASTER_SHA256 = "5cfaae462bf88066c36bed21fb07bbee16acf6b110840f57c7b2a760dbc80919";
const LOCK_KEY = "rfc.adminlock";
export const ADMIN_TRIES = 3;
const MASTER_WAITS_S = [15 * 60, 60 * 60, 3 * 3600, 6 * 3600, 12 * 3600, 23 * 3600 + 59 * 60];

async function sha256(text) {
	try {
		const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text ?? "").trim()));
		return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
	} catch {
		return "";	// no WebCrypto (not a secure context): nothing matches
	}
}

// This browser's copy (and the only one without the launcher)
function localState() {
	try {
		const v = JSON.parse(localStorage.getItem(LOCK_KEY) || "{}");
		return { wrong: Number(v.wrong) || 0, locked: !!v.locked, mwrong: Number(v.mwrong) || 0, lockouts: Number(v.lockouts) || 0,
			until: Number(v.until) || 0 };
	} catch {
		return { wrong: 0, locked: false, mwrong: 0, lockouts: 0, until: 0 };
	}
}
function keepLocal(v) {
	try {
		localStorage.setItem(LOCK_KEY, JSON.stringify(v));
	} catch {
		/* storage off */
	}
}
async function localCheck(kind, code) {
	const st = localState();
	const now = Date.now();
	let wait = Math.max(0, Math.ceil((st.until - now) / 1000));
	if (kind === "admin" && !st.locked) {
		if ((await sha256(code)) === CODE_SHA256) {
			keepLocal({ ...st, wrong: 0 });
			return { ok: true, locked: false, wait_s: 0 };
		}
		st.wrong++;
		st.locked = st.wrong >= ADMIN_TRIES;
		keepLocal(st);
	} else if (kind === "master" && st.locked && !wait) {
		if ((await sha256(code)) === MASTER_SHA256) {
			keepLocal({ wrong: 0, locked: false, mwrong: 0, lockouts: 0, until: 0 });
			return { ok: true, locked: false, wait_s: 0 };
		}
		st.mwrong++;
		if (st.mwrong >= ADMIN_TRIES) {
			st.mwrong = 0;
			st.until = now + 1000 * MASTER_WAITS_S[Math.min(st.lockouts, MASTER_WAITS_S.length - 1)];
			st.lockouts++;
			wait = Math.ceil((st.until - now) / 1000);
		}
		keepLocal(st);
	}
	return { ok: false, locked: st.locked, wait_s: wait };
}

// kind "status" | "admin" | "master": {ok, locked, wait_s}, from the launcher's file when it serves the editor. A lock
// either side knows of holds on both: this browser's goes to the launcher's file, the file's to this browser; a right
// master code clears both
async function launcher(kind, code = "") {
	try {
		const res = await fetch("/__rfc/admin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, code }) });
		const j = res.ok ? await res.json() : null;
		return j && typeof j.locked === "boolean" ? j : null;
	} catch {
		return null;	// no launcher (a saved page)
	}
}
async function check(kind, code = "") {
	let st = await launcher("status");
	if (!st) return localCheck(kind, code);
	if (localState().locked && !st.locked) st = (await launcher("lock")) || st;
	const r = kind === "status" ? st : await launcher(kind, code);
	if (!r) return localCheck(kind, code);
	if (r.ok && kind === "master") keepLocal({ wrong: 0, locked: false, mwrong: 0, lockouts: 0, until: 0 });
	else if (r.locked && !localState().locked) keepLocal({ ...localState(), locked: true });
	return r;
}

export const adminStatus = () => check("status");

// The administrator code: {ok, locked, wait_s}; ok: transmit may be allowed this session
export async function tryAdminCode(code) {
	const r = await check("admin", code);
	if (r.ok) {
		unlocked = true;
		const run = waiting;
		waiting = [];
		for (const fn of run) fn();
	}
	return r;
}

// The master reset code: {ok, locked, wait_s}; right: the administrator code can be tried again (three more times)
export const tryMasterCode = (code) => check("master", code);

// The amateur bands these radios transmit in (2 m, 1.25 m, 70 cm), where the amateur license section governs
const HAM = [[144000000, 148000000], [222000000, 225000000], [420000000, 450000000]];
export const inHamBand = (hz) => HAM.some(([lo, hi]) => hz >= lo && hz <= hi);

// Whether turning receive only off on channel r needs the code: its transmit frequency (its receive one when simplex
// or unset) outside the amateur bands. True when allowed now; false (and the code asked for) when not
export function mayAllowTx(r) {
	const hz = r.txHz || r.rxHz;
	if (unlocked || (hz && inHamBand(hz))) return true;
	prompt?.();
	return false;
}
