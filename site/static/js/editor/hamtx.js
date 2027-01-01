// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// Transmit on the amateur bands, for what the editor adds (RadioReference imports and downloads, Add Channel Groups'
// amateur simplex): off until the user gives an amateur call sign and accepts responsibility on the Radio tab. Kept
// in this browser (it is the user's acknowledgment, not the radio's setting). A call sign is checked for its form,
// and for US calls, when the launcher serves the editor, against the FCC's records through callook.info.
import { rrAccept } from "./rrterms.js";
import { withAdmin } from "./guard.js";

const KEY = "rfc.hamtx";

// An amateur call sign's form (ITU): one or two letters or a digit and a letter, then a digit, then up to four
// letters (N0CALL, W1XYZ, 2E0ABC, VE3XYZ, 9A1AA)
export function hamCallValid(s) {
	const c = String(s ?? "").trim().toUpperCase();
	return /^(?:[A-Z]{1,2}|[A-Z]\d|\d[A-Z])\d{1,2}[A-Z]{1,4}$/.test(c);
}

export function hamState() {
	try {
		const v = JSON.parse(localStorage.getItem(KEY) || "{}");
		return { call: String(v.call || ""), tx: !!v.tx, accepted: !!v.accepted };
	} catch {
		return { call: "", tx: false, accepted: false };
	}
}

function save(v) {
	try {
		localStorage.setItem(KEY, JSON.stringify(v));
	} catch {
		/* storage off: for this page only */
	}
}

// Whether what the editor adds may transmit on the amateur bands
export const hamTxAllowed = () => {
	const s = hamState();
	return s.tx && s.accepted && hamCallValid(s.call);
};

// A US call sign's license through callook.info (FCC data), by the launcher's relay: {status, name, class, expires}
// or null where it can't be asked
async function lookup(call) {
	try {
		const r = await fetch(`/x/?u=${encodeURIComponent(`https://callook.info/${encodeURIComponent(call)}/json`)}`);
		if (!r.ok) return null;
		const j = await r.json();
		return { status: j.status, name: j.name || "", cls: j.current?.operClass || "", expires: j.otherInfo?.expiryDate || "" };
	} catch {
		return null;
	}
}

// The Radio tab's section
export function hamPart({ h, t }) {
	const st = hamState();
	const call = h("input", { type: "text", id: "ham-call", value: st.call, maxlength: "10", autocomplete: "off", spellcheck: "false",
		style: "text-transform: uppercase; width: 9em" });
	const callNote = h("span", { class: "small" });
	const tx = h("input", { type: "checkbox", id: "ham-tx" });
	tx.checked = st.tx;
	const accept = h("input", { type: "checkbox", id: "ham-accept" });
	accept.checked = st.accepted;
	const status = h("p", { class: "small" });
	const notice = h("div", { class: "notice warn" },
		h("p", { class: "small" }, t("editor.ham.notice")),
		h("label", { class: "check" }, accept, " ", h("strong", {}, t("editor.ham.accept"))));
	const check = h("button", { type: "button", class: "btn quiet" }, t("editor.ham.check"));
	const sync = () => {
		const c = call.value.trim().toUpperCase();
		callNote.textContent = !c ? "" : hamCallValid(c) ? t("editor.ham.call_ok") : t("editor.ham.call_bad");
		notice.hidden = !tx.checked;
		const v = { call: c, tx: tx.checked, accepted: tx.checked && accept.checked };
		if (!tx.checked) accept.checked = false;
		save(v);
		status.textContent = !v.tx ? t("editor.ham.off") : !hamCallValid(c) ? t("editor.ham.need_call") :
			!v.accepted ? t("editor.ham.need_accept") : t("editor.ham.on", { call: c });
		status.className = "small " + (v.tx && v.accepted && hamCallValid(c) ? "ok-text" : "muted");
	};
	call.addEventListener("input", sync);
	tx.addEventListener("change", sync);
	accept.addEventListener("change", sync);
	check.addEventListener("click", async () => {
		const c = call.value.trim().toUpperCase();
		if (!hamCallValid(c)) return sync();
		callNote.textContent = t("editor.ham.checking");
		const r = await lookup(c);
		callNote.textContent = !r ? t("editor.ham.check_off") :
			r.status === "VALID" ? t("editor.ham.check_valid", { name: r.name, cls: r.cls, expires: r.expires }) : t("editor.ham.check_invalid");
	});
	sync();
	return [
		h("h3", {}, t("editor.ham.title")),
		h("p", { class: "small muted" }, t("editor.ham.help")),
		h("div", { class: "form-row form-inline" }, h("label", { for: "ham-call" }, t("editor.ham.call")), call, check, callNote),
		h("label", { class: "check" }, tx, " ", t("editor.ham.tx")),
		notice,
		status,
	];
}

// --- GMRS license: the licensee's call sign, kept in this browser beside the amateur one. Add Channel Groups uses it
// for GMRS transmit, and a call sign entered there is saved here. GMRS transmit needs the license found active in the
// FCC's own records (the FCC License View API, data.fcc.gov, through the launcher's relay): a call sign of the right
// form alone no longer turns it on (JARFF)

const GMRS_KEY = "rfc.gmrs";
export const gmrsFormValid = (s) => /^[A-Z]{4}\d{3}$|^[A-Z]{3}\d{4}$/.test(String(s ?? "").trim().toUpperCase());

export function gmrsState() {
	try {
		const v = JSON.parse(localStorage.getItem(GMRS_KEY) || "{}");
		return { call: String(v.call || ""), accepted: !!v.accepted, verified: String(v.verified || ""), name: String(v.name || ""),
			expires: String(v.expires || ""), checked: Number(v.checked) || 0 };
	} catch {
		return { call: "", accepted: false, verified: "", name: "", expires: "", checked: 0 };
	}
}

export function gmrsSave(v) {
	const old = gmrsState();
	const call = String(v.call ?? old.call).trim().toUpperCase();
	// A new call sign drops the last check's answer
	const keep = call === old.call ? old : { verified: "", name: "", expires: "", checked: 0 };
	try {
		localStorage.setItem(GMRS_KEY, JSON.stringify({ ...keep, ...v, call, accepted: !!(v.accepted ?? old.accepted) }));
	} catch {
		/* storage off */
	}
}

// The FCC's record of a GMRS call sign: {status: "active" | "inactive" | "not_gmrs" | "not_found" | "unreachable",
// name, expires, why}. Kept with the call sign; a check older than 30 days is made again. Asked first through the
// launcher's relay; when that fails (the FCC turns some requests away), the browser asks the FCC itself: the License
// View API answers as JSONP, a script any page may load (JARFF v0.2.6)
const fccUrl = (call, fmt) => `https://data.fcc.gov/api/license-view/basicSearch/getLicenses?searchValue=${encodeURIComponent(call)}&format=${fmt}`;

async function fccRelay(call) {
	const r = await fetch(`/x/?u=${encodeURIComponent(fccUrl(call, "json"))}`);
	const text = await r.text();
	if (!r.ok) throw new Error(text.slice(0, 160) || `launcher answered ${r.status}`);
	try {
		return JSON.parse(text);
	} catch {
		throw new Error("the FCC sent a page, not its records");
	}
}

function fccJsonp(call, ms = 20000) {
	return new Promise((resolve, reject) => {
		const cb = `__rfcFcc${Date.now()}${Math.floor(Math.random() * 1e6)}`;
		const el = document.createElement("script");
		const done = (fn, v) => {
			clearTimeout(timer);
			delete window[cb];
			el.remove();
			fn(v);
		};
		const timer = setTimeout(() => done(reject, new Error("no answer from data.fcc.gov")), ms);
		window[cb] = (j) => done(resolve, j);
		el.onerror = () => done(reject, new Error("data.fcc.gov couldn't be loaded"));
		el.src = `${fccUrl(call, "jsonp")}&callback=${cb}`;
		document.head.append(el);
	});
}

// GMRS in a license record: the service's name, its ULS code ZA (alone or as "ZA - ..."), or Part 95 personal radio
const GMRS_SERVICE = /general\s+mobile|gmrs|(^|[^a-z])za([^a-z]|$)/i;
// GMRS's own channels, 462.550-462.725 and 467.550-467.725 MHz, in a licence's frequency list (MHz or Hz)
function gmrsFrequency(text) {
	for (const m of String(text || "").matchAll(/\d+(?:\.\d+)?/g)) {
		let f = Number(m[0]);
		if (f > 1e6) f /= 1e6;
		if ((f >= 462.55 && f <= 462.725) || (f >= 467.55 && f <= 467.725)) return true;
	}
	return false;
}

export function fccReadLicenses(j, call) {
	let list = j?.Licenses?.License || [];
	if (!Array.isArray(list)) list = [list];
	const mine = list.filter((l) => String(l.callsign || "").toUpperCase() === call);
	if (!mine.length) {
		// "No matches" is an answer; any other failure is not
		const errs = [].concat(j?.Errors?.Err || []).map((e) => `${e.code || ""} ${e.msg || ""}`).join("; ");
		if (j?.status && j.status !== "OK" && !/no (license|match)|not found|110/i.test(errs)) return { status: "unreachable", why: errs || j.status };
		return { status: "not_found" };
	}
	const svc = (l) => `${l.serviceDesc || ""} ${l.radioServiceCode || ""} ${l.radioService || ""}`.trim();
	const gmrs = mine.filter((l) => GMRS_SERVICE.test(svc(l)));
	if (!gmrs.length) {
		// Not GMRS only when the record names another service; a record that names none can't say (v0.2.10)
		const named = mine.find((l) => svc(l));
		if (named) return { status: "not_gmrs", name: named.licName || "", service: svc(named) };
		// No service named: a Personal Use license, or any, with a GMRS-style call sign is read as GMRS (v0.3)
		if (!/^[KW][A-Z]{3}\d{3}$/.test(call) || mine.some((l) => l.categoryDesc && !/personal/i.test(l.categoryDesc)))
			return { status: "unknown", name: mine[0].licName || "", fields: Object.keys(mine[0]).join(", ") };
		gmrs.push(...mine);
	}
	const active = gmrs.find((l) => /active/i.test(l.statusDesc || ""));
	const l = active || gmrs[0];
	return { status: active ? "active" : "inactive", name: l.licName || "", expires: l.expiredDate || "" };
}

// RadioReference's copy of the FCC license database (the launcher's /rr/ op "fcc": fccGetCallsign), with the login
// the launcher keeps (Remember in a RadioReference download). The FCC's own servers turn some computers away
export async function fccRadioReference(call) {
	rrAccept();
	const r = await fetch("/rr/", { method: "POST", headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ op: "fcc", callsign: call }) });
	if (!r.ok) throw new Error(`RadioReference: the launcher answered ${r.status}`);
	const j = await r.json();
	if (!j.ok) throw new Error(`RadioReference: ${j.error || "no answer"}`);
	return j;
}

export function rrReadLicense(j, call) {
	if (!j.found || String(j.callsign || "").toUpperCase() !== call) return { status: "not_found" };
	// The service field, or anywhere in the record (RadioReference may name the field otherwise), or its frequencies
	const service = String(j.radioService || "").trim();
	let gmrs = GMRS_SERVICE.test(service) || (!service && GMRS_SERVICE.test(j.all || "")) || gmrsFrequency(j.frequencies || j.all);
	// No service named and no frequencies or locations: not a station license (a business or public safety license
	// lists both). With a GMRS-style call sign (two letters, two more, three digits) it is read as the GMRS license (v0.3)
	if (!gmrs && !service && !/\d{3}\.\d/.test(j.frequencies || "") && !String(j.locations || "").trim() && /^[KW][A-Z]{3}\d{3}$/.test(call))
		gmrs = true;
	if (!gmrs)
		return service ? { status: "not_gmrs", name: j.licensee || "", service }
			: { status: "unknown", name: j.licensee || "", fields: [].concat(j.fields || []).join(", ") };
	const active = /^a$|active/i.test(String(j.status || "").trim());
	return { status: active ? "active" : "inactive", name: j.licensee || "", expires: "" };
}

// The FCC's "Current Licenses by Callsign" report (fjallfoss.fcc.gov), read by the launcher: it lists only current
// licenses, each with its radio service, so a GMRS [ZA] listing is an active GMRS license (v0.4)
export async function fccReport(call) {
	const r = await fetch(`/fccgm/?call=${encodeURIComponent(call)}`);
	const text = await r.text();
	if (!r.ok) throw new Error(text.slice(0, 160) || `launcher answered ${r.status}`);
	return JSON.parse(text);
}

export function reportReadLicenses(j, call) {
	const mine = [].concat(j?.licenses || []).filter((l) => String(l.callsign || "").toUpperCase() === call);
	if (!mine.length) return { status: "not_found" };
	const gmrs = mine.find((l) => l.code === "ZA" || GMRS_SERVICE.test(l.service || ""));
	if (gmrs) return { status: "active", name: gmrs.licensee || "", expires: "" };
	return { status: "not_gmrs", name: mine[0].licensee || "", service: mine[0].service || "" };
}

export async function gmrsVerify(call) {
	call = String(call || "").trim().toUpperCase();
	if (!gmrsFormValid(call)) return { status: "not_found" };
	// Every source is asked until one finds the license active: one source's record read wrong (not GMRS, nothing
	// found) no longer ends the check. The best answer wins, with the source that gave it (v0.2.10)
	const why = [];
	const asks = [
		["FCC license report", async () => reportReadLicenses(await fccReport(call), call)],
		["FCC", async () => fccReadLicenses(await fccRelay(call), call)],
		["RadioReference", async () => rrReadLicense(await fccRadioReference(call), call)],
		["FCC (browser)", async () => fccReadLicenses(await fccJsonp(call), call)],
	];
	const rank = { active: 6, inactive: 5, not_gmrs: 4, unknown: 3, not_found: 2 };
	let best = null;
	for (const [source, ask] of asks) {
		try {
			const r = await ask();
			if (r.status === "unreachable") {
				why.push(r.why);
				continue;
			}
			r.source = source;
			if (!best || rank[r.status] > rank[best.status]) best = r;
			if (r.status === "active") break;
		} catch (e) {
			why.push(e.message || String(e));
		}
	}
	if (best) return { ...best, why: [...new Set(why.filter(Boolean))].join(" · ") };
	return { status: "unreachable", why: [...new Set(why.filter(Boolean))].join(" · ") };
}

// The GMRS call sign to use: of the right form, its notice accepted and the FCC's record found active, else ""
export const gmrsCall = () => {
	const s = gmrsState();
	return s.accepted && gmrsFormValid(s.call) && (s.verified === "active" || s.verified === "confirmed") ? s.call.toUpperCase() : "";
};

let gmrsRechecked = false;	// this page's visit has checked the license again

export function gmrsPart({ h, t }) {
	const st = gmrsState();
	const call = h("input", { type: "text", id: "gmrs-call", value: st.call, maxlength: "7", autocomplete: "off", spellcheck: "false",
		placeholder: "WXYZ123", style: "text-transform: uppercase; width: 9em" });
	const callNote = h("span", { class: "small" });
	const check = h("button", { type: "button", class: "btn" }, t("editor.ham.check"));
	// When no source answers: the administrator confirms the license by hand (the admin code), as RX Only's gate
	const confirm = h("button", { type: "button", class: "btn btn-quiet", hidden: true }, t("editor.gmrs.confirm"));
	const result = h("p", { class: "small" });
	const accept = h("input", { type: "checkbox", id: "gmrs-accept" });
	accept.checked = st.accepted;
	const status = h("p", { class: "small" });
	const notice = h("div", { class: "notice warn" },
		h("p", { class: "small" }, t("editor.gmrs.notice")),
		h("label", { class: "check" }, accept, " ", h("strong", {}, t("editor.gmrs.accept"))));
	const showResult = () => {
		const s = gmrsState();
		result.textContent = s.verified ? t("editor.gmrs.fcc." + (s.verified === "active" && !s.expires ? "active_noexp" : s.verified), { name: s.name, expires: s.expires }) : "";
		// what the record said and who answered, when it isn't found active: what to send to fix the check
		if (s.verified && s.verified !== "active" && s.verified !== "confirmed") {
			if (s.service) result.textContent += " " + t("editor.gmrs.fcc.listed", { service: s.service });
			if (s.fields) result.textContent += " " + t("editor.gmrs.fcc.fields", { fields: s.fields });
			if (s.source) result.textContent += " " + t("editor.gmrs.fcc.from", { source: s.source });
		}
		result.className = "small " + (s.verified === "active" || s.verified === "confirmed" ? "ok-text" : s.verified ? "warn-text" : "muted");
	};
	const sync = () => {
		const c = call.value.trim().toUpperCase();
		callNote.textContent = !c ? t("editor.gmrs.optional") : gmrsFormValid(c) ? "" : t("editor.lib.gmrs_bad");
		notice.hidden = !c;
		check.hidden = !gmrsFormValid(c);
		gmrsSave({ call: c, accepted: accept.checked });
		showResult();
		const s = gmrsState();
		status.textContent = !c ? t("editor.gmrs.off") : !gmrsFormValid(c) ? t("editor.lib.gmrs_bad") :
			s.verified !== "active" && s.verified !== "confirmed" ? t("editor.gmrs.need_check") : !accept.checked ? t("editor.ham.need_accept") : t("editor.gmrs.on", { call: c });
		status.className = "small " + (gmrsCall() ? "ok-text" : "muted");
	};
	const run = async () => {
		const c = call.value.trim().toUpperCase();
		result.textContent = t("editor.gmrs.checking");
		const r = await gmrsVerify(c);
		if (r.status !== "unreachable")
			gmrsSave({ call: c, verified: r.status, name: r.name || "", expires: r.expires || "", checked: Date.now(),
				service: r.service || "", fields: r.fields || "", source: r.source || "" });
		sync();
		// Not found as GMRS: the records may be read wrong, so the administrator can still confirm what the license says
		confirm.hidden = !["unreachable", "not_gmrs", "not_found", "unknown"].includes(r.status);
		if (r.status === "unreachable") {
			result.textContent = t("editor.gmrs.fcc.unreachable") + (r.why ? " " + t("editor.gmrs.fcc.why", { why: r.why }) : "");
			result.className = "small warn-text";
		}
	};
	check.addEventListener("click", run);
	confirm.hidden = !["not_gmrs", "not_found", "unknown"].includes(st.verified);
	confirm.addEventListener("click", () => withAdmin(() => {
		const c = call.value.trim().toUpperCase();
		gmrsSave({ call: c, verified: "confirmed", name: "", expires: "", checked: Date.now(), service: "", fields: "", source: "" });
		confirm.hidden = true;
		sync();
	}));
	call.addEventListener("input", sync);
	accept.addEventListener("change", sync);
	sync();
	// Checked again when the tab opens: once a visit until the license is found active (a result kept from an older
	// version, or a source that couldn't answer then, isn't kept showing), else when the check is older than 30 days
	const again = st.verified !== "active" ? !gmrsRechecked : Date.now() - st.checked > 30 * 864e5;
	if (gmrsFormValid(st.call) && st.verified !== "confirmed" && (!st.verified || again)) {
		gmrsRechecked = true;
		run();
	}
	return [
		h("h3", {}, t("editor.gmrs.title")),
		h("p", { class: "small muted" }, t("editor.gmrs.help")),
		h("div", { class: "form-row form-inline" }, h("label", { for: "gmrs-call" }, t("editor.lib.gmrs_call")), call, check, confirm, callNote),
		result,
		notice,
		status,
	];
}
