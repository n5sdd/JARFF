// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// RadioReference trunked systems into the Codeplug Editor's Systems (docs/spec/p25-codeplug.md): a P25 system's sites
// and control channels, its talkgroups as contacts, and a trunked channel per talkgroup to pick on the radio. The data
// comes from the RadioReference web service (through tools/jarff.py) or from a premium subscriber's site CSV
// download (RFSS, Site Dec, Site Hex, Site NAC, Description, County, Lat, Lon, Range, then the frequencies, a control
// channel marked c, an alternate a).

import { parse } from "./csv.js";
import { newChannel, assignNumbers } from "./model.js";
import { LIMITS } from "./records.js";
import { newSystem, setKind, syncModes, MODE_LIMITS } from "./channelmodes.js";
import { addTalkgroupContacts } from "./radioref.js";

export const P25_SYSTEM_TYPE = 3, P25_TRUNK_KIND = 3;
const norm = (h) => String(h ?? "").trim().toLowerCase();

// A site CSV's sites: [{rfss, site, nac, name, county, freqs: [{hz, use: "c" | "a" | ""}]}], or null for another layout
export function siteRows(text) {
	const rows = parse(text);
	const head = (rows[0] || []).map(norm);
	const at = (...names) => head.findIndex((h) => names.includes(h));
	const rfss = at("rfss"), site = at("site dec", "site", "site number"), hex = at("site hex"), nac = at("site nac", "nac");
	const name = at("description", "site description", "name"), county = at("county name", "county");
	if (rfss < 0 || (site < 0 && hex < 0)) return null;
	const known = new Set([rfss, site, hex, nac, name, county, at("lat"), at("lon"), at("range")]);
	const out = [];
	for (const r of rows.slice(1)) {
		if (!r.some((c) => String(c).trim())) continue;
		const freqs = [];
		r.forEach((cell, i) => {
			if (known.has(i)) return;
			const m = /^(\d{2,4}\.\d{1,6})\s*([ca]?)$/i.exec(String(cell).trim());
			if (m) freqs.push({ hz: Math.round(Number(m[1]) * 1e6), use: m[2].toLowerCase() });
		});
		const n = site >= 0 ? parseInt(r[site], 10) : parseInt(r[hex], 16);
		out.push({ rfss: parseInt(r[rfss], 10), site: Number.isFinite(n) ? n : null, nac: nac >= 0 ? parseInt(r[nac], 16) : null,
			name: name >= 0 ? String(r[name]).trim() : "", county: county >= 0 ? String(r[county]).trim() : "", freqs });
	}
	return out;
}

// A P25 trunked system from RadioReference's data, added to m:
//   {name, wacn, sysid (hex text or numbers; empty: any), sites: [{rfss, site, name, freqs: [{hz, use}]}],
//    talkgroups: [{id, name}], channels: make a trunked channel per talkgroup}
// Control channels are each site's frequencies marked c (primary) or a (alternate); a site with none marked gives all
// its frequencies, the radio hunting for the control channel. Listen only (the firmware transmits P25 only in the
// amateur bands, and the user turns transmit on). Returns {system, sites, controls, contacts, skippedContacts,
// channels, full: [what didn't fit]}
export function buildP25System(m, { name, wacn = "", sysid = "", sites = [], talkgroups = [], channels = true }) {
	const full = [];
	const hexOrNull = (v) => {
		if (v === "" || v == null) return null;
		const n = typeof v === "number" ? v : parseInt(String(v).replace(/^0x/i, ""), 16);
		return Number.isFinite(n) ? n : null;
	};
	m.systems ??= [];
	if (m.systems.length >= MODE_LIMITS.systems) throw new Error("systems_full");
	const sys = newSystem(m, P25_SYSTEM_TYPE, String(name || "P25 system").slice(0, MODE_LIMITS.name).trimEnd());
	sys.tx = false;
	Object.assign(sys.fields, { wacn: hexOrNull(wacn), sysid: hexOrNull(sysid), skipEnc: true });
	let controls = 0, siteCount = 0;
	const entries = [];
	sites.forEach((st, i) => {
		const g = Math.min(i, 254);
		const marked = st.freqs.filter((f) => f.use === "c" || f.use === "a" || f.use === "d");
		const ctl = (marked.length ? marked : st.freqs).filter((f) => f.hz > 0);
		if (!ctl.length) return;
		if (entries.length + 1 + ctl.length > MODE_LIMITS.entries) {
			full.push("entries");
			return;
		}
		entries.push({ cls: 1, group: g, rfss: Number.isFinite(st.rfss) ? st.rfss : null, site: Number.isFinite(st.site) ? st.site : null });
		for (const f of ctl) entries.push({ cls: 0, group: g, control: true, iden: 0, chanNo: 0, rxHz: f.hz, txHz: 0 });
		controls += ctl.length;
		siteCount++;
	});
	sys.entries = entries;
	m.systems.push(sys);
	assignNumbers(m.systems, MODE_LIMITS.systems);
	// The talkgroups as group contacts (the trunked channels' talk targets), then a channel each
	const tg = addTalkgroupContacts(m, talkgroups);
	if (tg.full) full.push("contacts");
	const byId = new Map();
	for (const c of m.contacts) if (c.type === "group" && !byId.has(`${c.id}|${c.name}`)) byId.set(`${c.id}|${c.name}`, c);
	// JARFF: one trunked channel for up to 32 talkgroups (an RX group list's room), following every
	// one of them, as a scan of the system's talkgroups; more talkgroups, more channels ("Name 2"...). channels "each":
	// a channel a talkgroup as well, to pick one by itself
	let made = 0;
	const picked = [];
	for (const t of talkgroups) {
		const cname = (t.name || `TG ${t.id}`).slice(0, LIMITS.name).trimEnd();
		const contact = byId.get(`${t.id}|${cname}`) || m.contacts.find((c) => c.type === "group" && c.id === t.id);
		if (contact && !picked.includes(contact)) picked.push(contact);
	}
	const trunkChannel = (cname, contact, list) => {
		const ch = newChannel({ name: cname, rxHz: 0, txHz: 0, rxOnly: true, colorCode: 1, timeslot: 1, contact: null });
		setKind(m, ch, P25_TRUNK_KIND);
		ch.system = sys;
		ch.contact = contact;
		ch.rxList = list;
		ch.tagTx = false;
		m.channels.push(ch);
		made++;
	};
	if (channels && picked.length) {
		const base = sys.name.slice(0, LIMITS.name).trimEnd();
		const parts = Math.ceil(picked.length / LIMITS.rxListContacts);
		for (let i = 0; i < parts; i++) {
			if (m.channels.length >= LIMITS.channels) {
				full.push("channels");
				break;
			}
			if (m.rxLists.length >= LIMITS.rxLists) {
				full.push("rxLists");
				break;
			}
			const members = picked.slice(i * LIMITS.rxListContacts, (i + 1) * LIMITS.rxListContacts);
			const tail = parts > 1 ? ` ${i + 1}` : "";
			const lname = base.slice(0, LIMITS.name - tail.length).trimEnd() + tail;
			const list = { number: 0, name: lname, contacts: members };
			m.rxLists.push(list);
			trunkChannel(lname, members[0], list);
		}
		assignNumbers(m.rxLists, LIMITS.rxLists);
		if (channels === "each") {
			for (const c of picked) {
				if (m.channels.length >= LIMITS.channels) {
					full.push("channels");
					break;
				}
				trunkChannel(c.name.slice(0, LIMITS.name).trimEnd(), c, null);
			}
		}
		assignNumbers(m.channels, LIMITS.channels);
	}
	syncModes(m);
	return { system: sys, sites: siteCount, controls, contacts: tg.added, skippedContacts: tg.skipped, channels: made, full };
}
