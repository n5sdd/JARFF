// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson
// JARFF: RadioReference use is accepted once before the first request that uses the key
const ACCEPTED = "n5sdd.rrTerms.1";
export const RR_TERMS = `RadioReference: terms of use

This program includes an application key for the RadioReference web service, only for programming your own radios with this program.

By choosing OK you agree:
• to sign in with your own RadioReference premium account;
• not to extract, copy, share or reuse the application key;
• not to bulk-download, resell or republish RadioReference data, and to follow RadioReference's terms (radioreference.com/terms);
• that you are responsible for your use. Abuse may get your access or the key revoked and may lead to legal action against you. The developer is not responsible for your misuse.

Choose Cancel if you do not agree.`;

export function rrAccept() {
	if (typeof window === "undefined") return;	// the Node tests
	try {
		if (localStorage.getItem(ACCEPTED)) return;
	} catch { /* no storage: ask each time */ }
	if (!window.confirm(RR_TERMS)) throw new Error("RadioReference terms not accepted");
	try {
		localStorage.setItem(ACCEPTED, new Date().toISOString());
	} catch { /* asked again next time */ }
}
