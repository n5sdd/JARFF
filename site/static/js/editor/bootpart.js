// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// Radio tab: the startup picture (codeplug/bootimage.js). Any picture the browser opens, fitted or cropped to the
// chosen radio's screen, brought down to 14 colors, shown as the radio will show it, and written with the codeplug.
// The picture chosen and the options stay here (not in the codeplug) while the page is open, so changing an option
// makes the picture again from the original.
import { SCREENS, quantize, toRGBA, imageBytes, FLAG_TEXT, FLAG_NO_FOOT } from "../codeplug/bootimage.js";

const RADIO_NAMES = { dm32: "Baofeng DM-32UV", dm1701: "Baofeng DM-1701", db25d: "Radioddity DB25-D Pro",
	d578uv: "AnyTone AT-D578UV / UVA", dm36: "Baofeng DM-36", gd88: "Radioddity GD-88", md380: "TYT MD-380", mduv380: "TYT MD-UV380" };
// Radios with no startup picture: a black and white screen, or none
const NO_PICTURE = ["Baofeng DM-1801 Pro", "TYT MD-9600", "Radtel RT-10"];
// The band the radio draws under the picture when the boot text is on (ui_screens.c ui_draw_splash): the footer's
// font height ff, a line's lf, 2 px around (v0.3: the picture is made to the room above it, so none of it is covered)
const BAND = { dm32: { ff: 16, lf: 24 }, dm1701: { ff: 8, lf: 12 }, db25d: { ff: 8, lf: 12 }, d578uv: { ff: 8, lf: 12 },
	dm36: { ff: 16, lf: 24 }, gd88: { ff: 16, lf: 24 }, md380: { ff: 8, lf: 12 }, mduv380: { ff: 8, lf: 12 } };

function bootLines(model) {
	const g = model.general || {};
	return [g.bootLine1, g.bootLine2].filter((x) => x && String(x).trim()).length;
}

// The picture's size for a radio: its whole screen, or with the boot text the room above the band
// foot: the radio and version line along the very bottom; off, the picture takes its room (v0.4.4)
export function bootArea(id, text, lines, foot = true) {
	const s = SCREENS[id], b = BAND[id];
	if (!text || (!foot && !lines)) return { w: s.w, h: s.h, band: 0 };
	const band = (foot ? b.ff : 0) + (lines ? lines * b.lf + 2 : 0) + 2;
	return { w: s.w, h: s.h - band, band };
}
const st = { radio: null, src: null, srcName: "", fit: "fill", bg: "#000000", dither: true, text: true, foot: true };
const flagsOf = (text, foot) => (text ? FLAG_TEXT | (foot ? 0 : FLAG_NO_FOOT) : 0);
const footOf = (img) => !(img.flags & FLAG_NO_FOOT);

// The radio whose screen the picture is for: the connected one, else the one the stored picture fits, else the
// DM-32UV
function radioFor(api) {
	if (st.radio) return st.radio;
	const board = String(api.radio?.id || "").toLowerCase();
	for (const id of Object.keys(SCREENS)) if (board.includes(id)) return id;
	const img = api.model.general.bootImage;
	if (img) for (const [id, s] of Object.entries(SCREENS)) if (s.w === img.w) return id;	// the widths differ
	return "dm32";
}

// The original drawn at the screen's size: fill (cover, cropped at the middle) or fit (whole, on the background)
function scaled(src, w, h, mode = st.fit) {
	const c = document.createElement("canvas");
	c.width = w;
	c.height = h;
	const g = c.getContext("2d", { willReadFrequently: true });
	g.fillStyle = st.bg;
	g.fillRect(0, 0, w, h);
	const sw = src.width, sh = src.height;
	const k = mode === "fill" ? Math.max(w / sw, h / sh) : Math.min(w / sw, h / sh);
	const dw = sw * k, dh = sh * k;
	g.imageSmoothingQuality = "high";
	g.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
	return g.getImageData(0, 0, w, h).data;
}

function make(api, id = radioFor(api), text = st.text, foot = st.foot) {
	const a = bootArea(id, text, bootLines(api.model), foot);
	return quantize(scaled(st.src, a.w, a.h), a.w, a.h, { dither: st.dither, flags: flagsOf(text, foot) });
}

// A stored picture made again at another size (another radio, the boot text turned on or off, a line added): from
// the original when it is still open here, else from the stored picture itself, whole (v0.3)
function remade(img, id, text, model, foot = footOf(img)) {
	const a = bootArea(id, text, bootLines(model), foot);
	const flags = flagsOf(text, foot);
	if (img.w === a.w && img.h === a.h && (img.flags & (FLAG_TEXT | FLAG_NO_FOOT)) === flags) return null;
	if (st.src) return quantize(scaled(st.src, a.w, a.h), a.w, a.h, { dither: st.dither, flags });
	const c = document.createElement("canvas");
	c.width = img.w;
	c.height = img.h;
	c.getContext("2d").putImageData(new ImageData(toRGBA(img), img.w, img.h), 0, 0);
	return quantize(scaled(c, a.w, a.h, "fit"), a.w, a.h, { dither: false, flags });
}

// Before a write: the picture fitted to the radio on the cable, if it was made for another one or its boot text
// changed. Returns the picture to store, or null when it fits already (app.js planWrite)
export function fitBootImage(model, radioId) {
	const img = model.general?.bootImage;
	const id = Object.keys(SCREENS).find((k) => String(radioId || "").toLowerCase().includes(k));
	if (!img || !id) return null;
	return remade(img, id, !!(img.flags & FLAG_TEXT), model);
}

function store(api, img, label) {
	api.change(label, () => {
		api.model.general = { ...api.model.general, bootImage: img };
	});
}

// The preview: the picture centered on the screen, with the band of text the radio draws over its bottom
function drawPreview(canvas, api, img) {
	const s = SCREENS[radioFor(api)];
	const k = s.w < 200 ? 2 : 1;
	canvas.width = s.w * k;
	canvas.height = s.h * k;
	const g = canvas.getContext("2d");
	g.imageSmoothingEnabled = false;
	g.fillStyle = "#000";
	g.fillRect(0, 0, canvas.width, canvas.height);
	if (!img) return;
	const c = document.createElement("canvas");
	c.width = img.w;
	c.height = img.h;
	c.getContext("2d").putImageData(new ImageData(toRGBA(img), img.w, img.h), 0, 0);
	const id = radioFor(api);
	const text = !!(img.flags & FLAG_TEXT);
	const foot = footOf(img);
	const room = text ? s.h - bootArea(id, true, bootLines(api.model), foot).band : s.h;
	// above the band, centered there, as the radio places it (a picture taller than the room: on the whole screen)
	const top = img.h <= room ? (room - img.h) / 2 : (s.h - img.h) / 2;
	g.drawImage(c, ((s.w - img.w) / 2) * k, top * k, img.w * k, img.h * k);
	if (text) {
		const gen = api.model.general;
		const lines = [gen.bootLine1, gen.bootLine2].filter((x) => x && x.trim());
		const lh = BAND[id].lf * k, fh = BAND[id].ff * k;	// the radio's fonts (ui_screens.c splash)
		const band = !foot && !lines.length ? 0 : (foot ? fh : 0) + (lines.length ? lines.length * lh + 2 * k : 0) + 2 * k;
		g.fillStyle = "#000";
		g.fillRect(0, canvas.height - band, canvas.width, band);
		g.textAlign = "center";
		g.textBaseline = "top";
		g.fillStyle = "#fff";
		g.font = `bold ${lh - 2 * k}px sans-serif`;
		lines.forEach((l, i) => g.fillText(l, canvas.width / 2, canvas.height - band + k + i * lh));
		g.fillStyle = "#999";
		g.font = `${fh - k}px sans-serif`;
		if (foot) g.fillText(`${RADIO_NAMES[radioFor(api)].replace(/^\S+ /, "")}  JARFF`, canvas.width / 2, canvas.height - fh);
	}
}

export function bootImagePart(api) {
	const { h, t, button } = api;
	const img = api.model.general.bootImage || null;
	const radio = radioFor(api);
	const s = SCREENS[radio];
	const canvas = h("canvas", { class: "boot-preview", "aria-label": t("editor.boot.preview") });
	const file = h("input", { type: "file", accept: "image/*", hidden: true });
	const info = h("p", { class: "small" });
	const sel = h("select", { "aria-label": t("editor.boot.radio") },
		...Object.keys(SCREENS).map((id) => h("option", { value: id }, `${RADIO_NAMES[id]} (${SCREENS[id].w} × ${SCREENS[id].h})`)),
		...NO_PICTURE.map((name) => h("option", { disabled: true }, t("editor.boot.no_picture", { radio: name }))));
	sel.value = radio;
	const fit = h("select", { "aria-label": t("editor.boot.fit") },
		h("option", { value: "fill" }, t("editor.boot.fill")), h("option", { value: "fit" }, t("editor.boot.fit_whole")));
	fit.value = st.fit;
	const bg = h("input", { type: "color", value: st.bg, "aria-label": t("editor.boot.bg") });
	const dither = h("input", { type: "checkbox", id: "boot-dither" });
	dither.checked = st.dither;
	const text = h("input", { type: "checkbox", id: "boot-text" });
	text.checked = img ? !!(img.flags & FLAG_TEXT) : st.text;
	const foot = h("input", { type: "checkbox", id: "boot-foot" });
	foot.checked = img ? footOf(img) : st.foot;
	foot.disabled = !text.checked;
	if (img) st.foot = footOf(img);
	const remove = button(t("editor.boot.remove"), () => store(api, null, t("editor.boot.undo_remove")), { disabled: !img, quiet: true });
	const choose = button(t("editor.boot.choose"), () => file.click());
	const again = () => {
		if (st.src) store(api, make(api), t("editor.boot.undo"));
	};
	file.addEventListener("change", async () => {
		const f = file.files?.[0];
		if (!f) return;
		try {
			st.src = await createImageBitmap(f);
			st.srcName = f.name;
			again();
		} catch {
			api.say(t("editor.boot.bad_file", { name: f.name }), "bad");
		}
	});
	sel.addEventListener("change", () => {
		st.radio = sel.value;
		if (st.src) again();
		else api.refresh();
	});
	fit.addEventListener("change", () => { st.fit = fit.value; again(); });
	bg.addEventListener("change", () => { st.bg = bg.value; again(); });
	dither.addEventListener("change", () => { st.dither = dither.checked; again(); });
	text.addEventListener("change", () => {
		st.text = text.checked;
		const cur = api.model.general.bootImage;
		// the picture made to the new room: smaller with the text, the whole screen without
		if (cur) store(api, remade(cur, radio, st.text, api.model) || { ...cur, flags: st.text ? cur.flags | FLAG_TEXT : cur.flags & ~FLAG_TEXT },
			t("editor.boot.undo"));
	});
	foot.addEventListener("change", () => {
		st.foot = foot.checked;
		const cur = api.model.general.bootImage;
		// the picture made to the new room: taller without the line
		if (cur) store(api, remade(cur, radio, !!(cur.flags & FLAG_TEXT), api.model, st.foot) || { ...cur, flags: flagsOf(!!(cur.flags & FLAG_TEXT), st.foot) },
			t("editor.boot.undo"));
	});
	// A picture made for another radio, or before a boot line was added or removed: made again to fit, at once
	if (img) {
		const again2 = remade(img, radio, !!(img.flags & FLAG_TEXT), api.model);
		if (again2) queueMicrotask(() => store(api, again2, t("editor.boot.fitted", { radio: RADIO_NAMES[radio] })));
	}
	drawPreview(canvas, api, img);
	if (!img) info.textContent = t("editor.boot.none");
	else {
		const a = bootArea(radio, !!(img.flags & FLAG_TEXT), bootLines(api.model), footOf(img));
		const fits = img.w === a.w && img.h === a.h;
		info.textContent = t("editor.boot.info", { w: img.w, h: img.h, colors: img.colors, kb: Math.ceil(imageBytes(img) / 1024) }) +
			(fits ? "" : " " + t("editor.boot.other_size", { w: s.w, h: s.h }));
		info.className = "small " + (fits ? "" : "warn-text");
	}
	return [
		h("h3", {}, t("editor.boot.title")),
		h("p", { class: "small muted" }, t("editor.boot.help")),
		h("div", { class: "boot-pick" },
			h("div", { class: "boot-controls" },
				h("label", { class: "field" }, h("span", {}, t("editor.boot.radio")), sel),
				h("div", { class: "ed-toolbar" }, choose, remove, file),
				st.srcName ? h("p", { class: "small muted" }, t("editor.boot.from", { name: st.srcName })) : null,
				h("label", { class: "field" }, h("span", {}, t("editor.boot.fit")), fit),
				h("label", { class: "field" }, h("span", {}, t("editor.boot.bg")), bg),
				h("label", { class: "check" }, dither, " ", t("editor.boot.dither")),
				h("label", { class: "check" }, text, " ", t("editor.boot.text")),
				h("label", { class: "check boot-sub" }, foot, " ", t("editor.boot.foot")),
				info),
			h("figure", { class: "boot-figure" }, canvas, h("figcaption", { class: "small muted" }, t("editor.boot.preview_note")))),
	].filter(Boolean);
}
