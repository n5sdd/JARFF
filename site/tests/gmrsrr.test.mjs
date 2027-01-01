// SPDX-License-Identifier: MIT
// The GMRS check's RadioReference source (JARFF v0.2.8)
import test from "node:test";
import assert from "node:assert/strict";
import { rrReadLicense, fccReadLicenses } from "../static/js/editor/hamtx.js";

test("RadioReference FCC answer: an active GMRS license", () => {
	const r = rrReadLicense({ found: true, callsign: "WZZZ999", status: "A", radioService: "ZA - General Mobile Radio (GMRS)", licensee: "Doe, Jane" }, "WZZZ999");
	assert.equal(r.status, "active");
	assert.equal(r.name, "Doe, Jane");
});
test("RadioReference FCC answer: expired, other service, not found", () => {
	assert.equal(rrReadLicense({ found: true, callsign: "WZZZ999", status: "Expired", radioService: "GMRS" }, "WZZZ999").status, "inactive");
	assert.equal(rrReadLicense({ found: true, callsign: "N0CALL", status: "Active", radioService: "HA - Amateur" }, "N0CALL").status, "not_gmrs");
	assert.equal(rrReadLicense({ found: false }, "WZZZ999").status, "not_found");
	assert.equal(rrReadLicense({ found: true, callsign: "WXYZ123" }, "WZZZ999").status, "not_found");
});
test("GMRS found by its code, its frequencies, or the FCC's description", () => {
	assert.equal(rrReadLicense({ found: true, callsign: "WZZZ999", status: "Active", radioService: "ZA" }, "WZZZ999").status, "active");
	assert.equal(rrReadLicense({ found: true, callsign: "WZZZ999", status: "Active", radioService: "Personal Radio",
		frequencies: "462.5500000 462.5750000 467.5500000" }, "WZZZ999").status, "active");
	assert.equal(rrReadLicense({ found: true, callsign: "WZZZ999", status: "Active", radioService: "IG", frequencies: "151.8200" }, "WZZZ999").status, "not_gmrs");
	// no service field: GMRS found elsewhere in the record, else unknown (not "not GMRS")
	assert.equal(rrReadLicense({ found: true, callsign: "WZZZ999", status: "A", radioService: "", all: "WZZZ999 A General Mobile Radio Service" }, "WZZZ999").status, "active");
	// no service, no frequencies or locations, a GMRS-style call: GMRS; a call of another shape: unknown
	assert.equal(rrReadLicense({ found: true, callsign: "WZZZ999", status: "A", radioService: "", all: "WZZZ999 A", fields: ["callsign", "status"] }, "WZZZ999").status, "active");
	const u = rrReadLicense({ found: true, callsign: "KA1ABC", status: "A", radioService: "", all: "KA1ABC A", fields: ["callsign", "status"] }, "KA1ABC");
	assert.equal(u.status, "unknown");
	assert.match(u.fields, /callsign/);
	assert.equal(rrReadLicense({ found: true, callsign: "WQAB123", status: "A", radioService: "", frequencies: "151.8200 FM", locations: "1 Main St" }, "WQAB123").status, "unknown");
	const none = fccReadLicenses({ status: "OK", Licenses: { License: [{ callsign: "WZZZ999", statusDesc: "Active" }] } }, "WZZZ999");
	assert.equal(none.status, "active");
	assert.equal(fccReadLicenses({ status: "OK", Licenses: { License: [{ callsign: "WQAB123", statusDesc: "Active", categoryDesc: "Site-based" }] } }, "WQAB123").status, "unknown");
	const fcc = { status: "OK", Licenses: { License: [{ callsign: "WZZZ999", serviceDesc: "General Mobile Radio (GMRS)", statusDesc: "Active", licName: "D", expiredDate: "01/01/2034" }] } };
	assert.equal(fccReadLicenses(fcc, "WZZZ999").status, "active");
	const biz = { status: "OK", Licenses: { License: { callsign: "WQAB123", serviceDesc: "Industrial/Business Pool, Conventional", statusDesc: "Active" } } };
	const r = fccReadLicenses(biz, "WQAB123");
	assert.equal(r.status, "not_gmrs");
	assert.match(r.service, /Business/);
});
test("one source's wrong answer doesn't end the check: the next source finds it active", async () => {
	const { gmrsVerify } = await import("../static/js/editor/hamtx.js");
	const old = globalThis.fetch;
	globalThis.fetch = async (url) => {
		if (String(url).startsWith("/x/"))
			return { ok: true, text: async () => JSON.stringify({ status: "OK", Licenses: { License: [{ callsign: "WZZZ999", serviceDesc: "Industrial/Business Pool", statusDesc: "Active" }] } }) };
		return { ok: true, json: async () => ({ ok: true, found: true, callsign: "WZZZ999", status: "A", radioService: "ZA", licensee: "DOE" }) };
	};
	try {
		const r = await gmrsVerify("WZZZ999");
		assert.equal(r.status, "active");
		assert.equal(r.source, "RadioReference");
	} finally {
		globalThis.fetch = old;
	}
});
test("the FCC license report lists the call under GMRS: active, even when RadioReference's copy says expired", async () => {
	const { gmrsVerify, reportReadLicenses } = await import("../static/js/editor/hamtx.js");
	assert.equal(reportReadLicenses({ licenses: [{ callsign: "WZZZ999", service: "Amateur [HA]", code: "HA" }] }, "WZZZ999").status, "not_gmrs");
	assert.equal(reportReadLicenses({ nomatch: true, licenses: [] }, "WZZZ999").status, "not_found");
	const old = globalThis.fetch;
	globalThis.fetch = async (url) => {
		if (String(url).startsWith("/fccgm/"))
			return { ok: true, text: async () => JSON.stringify({ found: true, licenses: [{ callsign: "WZZZ999", service: "General Mobile Radio (GMRS) [ZA]", code: "ZA", licensee: "Doe, Jane" }] }) };
		if (String(url).startsWith("/x/")) return { ok: false, text: async () => "data.fcc.gov answered 403 Forbidden" };
		return { ok: true, json: async () => ({ ok: true, found: true, callsign: "WZZZ999", status: "E", radioService: "ZA", licensee: "DOE" }) };
	};
	try {
		const r = await gmrsVerify("WZZZ999");
		assert.equal(r.status, "active");
		assert.equal(r.source, "FCC license report");
		assert.equal(r.name, "Doe, Jane");
	} finally {
		globalThis.fetch = old;
	}
});
