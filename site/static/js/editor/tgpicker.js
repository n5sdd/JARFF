// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// Picking talkgroups from a long list (a RadioReference system, a DMR network): a filter, categories, select what's
// shown, and a count against the room left in the contacts. Returns the picked items, list order.
import { getPref, setPref } from "./prefs.js";

const SHOW_MAX = 400;	// rows drawn at once: a narrower filter for more

// pickTalkgroups(api, {title, lead, items: [{id, name, desc, cat, enc}], room, extra: [nodes after the list],
// okLabel}, onPick(items, close)) — onPick may be async; close() ends the dialog
// popular: talkgroup numbers to offer first (a network's most used), in that order; with it a sort choice is shown
export function pickTalkgroups(api, { title, lead, items, room, extra = [], okLabel, popular = null }, onPick) {
	const { h, t } = api;
	const picked = new Set();
	const filter = h("input", { type: "search", placeholder: t("editor.tg.filter"), style: "width: 100%" });
	const cat = h("select", {}, h("option", { value: "" }, t("editor.tg.all_cats")),
		...[...new Set(items.map((x) => x.cat).filter(Boolean))].sort().map((c) => h("option", { value: c }, c)));
	const hideEnc = h("input", { type: "checkbox" });
	hideEnc.checked = true;
	const list = h("div", { class: "rr-results tg-list" });
	const rank = new Map((popular || []).map((id, i) => [String(id), i]));
	const sort = h("select", { "aria-label": t("editor.tg.sort") },
		...(popular ? [h("option", { value: "popular" }, t("editor.tg.sort_popular"))] : []),
		h("option", { value: "" }, t("editor.tg.sort_none")), h("option", { value: "number" }, t("editor.tg.sort_number")),
		h("option", { value: "name" }, t("editor.tg.sort_name")));
	// By number unless the user chose another order, which is remembered (prefs.js), the same for every talkgroup list
	const saved = getPref("tgSort", "number");
	sort.value = [...sort.options].some((o) => o.value === saved) ? saved : "number";
	const ordered = (arr) => {
		const a = [...arr];
		if (sort.value === "number") a.sort((x, y) => Number(x.id) - Number(y.id));
		else if (sort.value === "name") a.sort((x, y) => String(x.name || "").localeCompare(String(y.name || "")));
		else if (sort.value === "popular") a.sort((x, y) => (rank.get(String(x.id)) ?? 1e9) - (rank.get(String(y.id)) ?? 1e9));
		return a;	// Array.prototype.sort is stable: the rest keep the list's order
	};
	const count = h("p", { class: "small" });
	const shown = () => {
		const q = filter.value.trim().toLowerCase();
		return items.filter((x) => (!cat.value || x.cat === cat.value) && (!hideEnc.checked || !x.enc) &&
			(!q || String(x.id).includes(q) || `${x.name} ${x.desc || ""} ${x.cat || ""}`.toLowerCase().includes(q)));
	};
	const recount = () => {
		const over = room != null && picked.size > room;
		count.textContent = t("editor.tg.count", { n: picked.size, room: room ?? "∞" }) + (over ? " " + t("editor.tg.over") : "");
		count.className = "small " + (over ? "bad-text" : "muted");
		go.disabled = picked.size === 0;
	};
	const draw = () => {
		const s = ordered(shown());
		const rows = s.slice(0, SHOW_MAX).map((x) => {
			const i = items.indexOf(x);
			const b = h("input", { type: "checkbox" });
			b.checked = picked.has(i);
			b.addEventListener("change", () => {
				if (b.checked) picked.add(i);
				else picked.delete(i);
				recount();
			});
			return h("div", {}, h("label", { class: "check" }, b, " ", h("strong", {}, String(x.id)), " ", x.name || "",
				x.desc && x.desc !== x.name ? h("span", { class: "small muted" }, ` ${x.desc}`) : "",
				x.cat ? h("span", { class: "small muted" }, ` · ${x.cat}`) : "", x.enc ? h("span", { class: "small muted" }, ` · ${t("editor.tg.enc")}`) : ""));
		});
		if (s.length > SHOW_MAX) rows.push(h("p", { class: "small muted" }, t("editor.tg.more", { n: s.length - SHOW_MAX })));
		if (!s.length) rows.push(h("p", { class: "small muted" }, t("editor.tg.none")));
		list.replaceChildren(...rows);
		recount();
	};
	const all = h("button", { type: "button", class: "btn quiet" }, t("editor.tg.select_shown"));
	all.addEventListener("click", () => {
		for (const x of shown()) picked.add(items.indexOf(x));
		draw();
	});
	const none = h("button", { type: "button", class: "btn quiet" }, t("editor.tg.clear"));
	none.addEventListener("click", () => {
		picked.clear();
		draw();
	});
	filter.addEventListener("input", draw);
	cat.addEventListener("change", draw);
	sort.addEventListener("change", () => {
		setPref("tgSort", sort.value);
		draw();
	});
	hideEnc.addEventListener("change", draw);
	const body = [
		lead ? h("p", {}, lead) : "",
		h("div", { class: "form-row" }, filter),
		h("div", { class: "ed-actions" }, cat, sort, all, none, h("label", { class: "check" }, hideEnc, " ", t("editor.tg.hide_enc"))),
		list, count, ...extra,
	];
	let go;
	const d = api.dialog(title, body, okLabel || t("editor.tg.add"), async (close) => {
		const sel = items.filter((_, i) => picked.has(i));
		if (!sel.length) return;
		await onPick(sel, close);
	});
	go = d.querySelector(".confirm-actions button:last-child");
	draw();
	return d;
}
