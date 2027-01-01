// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson
// Radio Menu tab, at the top: the voice that says channel numbers, written with the codeplug (codeplug/voicepack.js)
import { parseVoicePack } from "../codeplug/voicepack.js";

const BASE = new URL("../../voice/", import.meta.url);
let packs = null;	// index.json

export function voicePart(api) {
	const { h } = api;
	const now = api.model.general.voicePack || null;
	const sel = h("select", { id: "m-voice" }, h("option", { value: "" }, "None (silent)"));
	const note = h("p", { class: "small muted" }, "Says the channel number. Written to the radio with the codeplug; also turn on Voice prompts in the radio's Sound settings.");
	const fill = () => {
		for (const p of packs) sel.append(h("option", { value: p.id }, p.label));
		sel.value = now?.id || "";
	};
	if (packs) fill();
	else fetch(new URL("index.json", BASE)).then((r) => r.json()).then((j) => { packs = j; fill(); }).catch(() => { note.textContent = "The voices could not be loaded."; });
	sel.addEventListener("change", async () => {
		try {
			let pack = null;
			if (sel.value) {
				const r = await fetch(new URL(`${sel.value}.bin`, BASE));
				if (!r.ok) throw new Error(`HTTP ${r.status}`);
				pack = parseVoicePack(new Uint8Array(await r.arrayBuffer()));
				if (!pack) throw new Error("bad voice file");
			}
			api.change("Channel voice", () => {
				api.model.general = { ...api.model.general, voicePack: pack };
			});
		} catch (e) {
			note.textContent = `That voice could not be loaded (${e.message}).`;
		}
	});
	// The picker goes on the title row, the note under the help: no height the settings need
	return { label: h("label", { for: "m-voice" }, "Channel voice"), sel, note };
}
