#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
# The Codeplug Editor and the firmware installer each as one .html file that opens from disk (N5SDD a RadioFoundry
# Fork): a browser won't load a page's module scripts or fetch its files from a file: address, so the scripts are
# bundled (esbuild), and the styles, pictures and data files are put in the page itself.
#
# Usage: tools/singlefile.py --site build/site --out DIR --esbuild PATH
import argparse
import base64
import json
import mimetypes
import os
import re
import shutil
import subprocess
import tempfile

PAGES = {"codeplug": "JARFF.html", "flash": "JARFF Install Firmware.html"}
NAV = {"codeplug": "Codeplug Editor", "flash": "Install Firmware"}
DATA_DIRS = ("data", "firmware", "static/voice", "static/img/screens", "static/img/radios")

# Answers the page's own file requests from what the page carries; everything on the network goes out as usual. Links
# between the two pages go to the two files
SHIM = r"""
(() => {
const files = JSON.parse(document.getElementById("rfc-files").textContent);
const base = new URL(".", location.href).href;
const net = window.fetch.bind(window);
const keyOf = (url) => {
	const u = new URL(url, location.href);
	if (u.protocol !== "file:") return null;
	const path = u.href.split(/[?#]/)[0];
	return path.startsWith(base) ? decodeURIComponent(path.slice(base.length)) : "";
};
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
window.fetch = async (input, init) => {
	const key = keyOf(typeof input === "string" || input instanceof URL ? input : input.url);
	if (key === null) return net(input, init);
	const f = files[key];
	return f ? new Response(bytes(f[1]), { status: 200, headers: { "Content-Type": f[0] } }) : new Response("", { status: 404 });
};
const picture = (img) => {
	const src = img.getAttribute("src") || "";
	const f = files[src.split(/[?#]/)[0].replace(/^(\.\/)+/, "")];
	if (f && !src.startsWith("data:")) img.src = `data:${f[0]};base64,${f[1]}`;
};
new MutationObserver((list) => {
	for (const m of list) {
		if (m.type === "attributes" && m.target.tagName === "IMG") picture(m.target);
		for (const n of m.addedNodes) if (n.nodeType === 1) (n.tagName === "IMG" ? [n] : n.querySelectorAll("img")).forEach(picture);
	}
}).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
addEventListener("click", (e) => {
	const a = e.target.closest?.("a[href]");
	const href = a?.getAttribute("href") || "";
	if (!a || /^([#?]|[a-z]+:)/i.test(href)) return;
	const to = /(^|\/)flash\//.test(href) ? "__FLASH__" : /(^|\/)codeplug\//.test(href) ? "__CODEPLUG__" : null;
	e.preventDefault();
	if (to) location.href = encodeURI(to) + (href.match(/[?#].*$/)?.[0] || "");
}, true);
})();
"""


def read(path, mode="r"):
	with open(path, mode, **({} if "b" in mode else {"encoding": "utf-8"})) as f:
		return f.read()


def data_uri(path):
	kind = mimetypes.guess_type(path)[0] or "application/octet-stream"
	return f"data:{kind};base64,{base64.b64encode(read(path, 'rb')).decode()}"


def inline_js(code):
	return code.replace("</script", "<\\/script").replace("<!--", "<\\!--")


def build(site, page, out, esbuild):
	html = read(os.path.join(site, page, "index.html"))
	here = os.path.join(site, page)
	local = lambda ref: os.path.normpath(os.path.join(here, ref.split("?")[0]))

	html = re.sub(r'<link rel="(alternate|canonical)"[^>]*>\n?', "", html)
	html = re.sub(r'<link rel="apple-touch-icon"[^>]*>\n?|<link rel="icon"[^>]*\.png[^>]*>\n?', "", html)
	html = re.sub(r'<link rel="icon" href="([^"]+)"', lambda m: f'<link rel="icon" href="{data_uri(local(m[1]))}"', html)
	html = re.sub(r'<link rel="stylesheet" href="([^"]+)">', lambda m: f"<style>\n{read(local(m[1]))}\n</style>", html)
	html = re.sub(r'(<img\b[^>]*?\bsrc=")(\.\./static/[^"]+)"', lambda m: m[1] + data_uri(local(m[2])) + '"', html)

	# the menu: only the two pages there are; the language links and the other pages' links go
	links = "".join(f'<a href="../{k}/index.html"{" aria-current=page" if k == page else ""}>{v}</a>' for k, v in NAV.items())
	html, n = re.subn(r'(<nav\b[^>]*id="site-nav"[^>]*>).*?</nav>', lambda m: m[1] + links + "</nav>", html, flags=re.S)
	assert n == 1, f"{page}: no site menu"

	scripts, classic = [], []

	def script(m):
		attrs, src = m[1], m[2]
		(scripts if 'type="module"' in attrs else classic).append(local(src))
		return ""
	html = re.sub(r'<script\b([^>]*?)\ssrc="([^"]+)"[^>]*></script>\n?', script, html)
	with tempfile.TemporaryDirectory() as tmp:
		entry = os.path.join(tmp, "entry.js")
		with open(entry, "w") as f:
			f.write("".join(f"import {json.dumps(os.path.abspath(p))};\n" for p in scripts))
		js = subprocess.run([esbuild, entry, "--bundle", "--format=esm", "--charset=utf8", "--log-level=error",
				     "--define:import.meta.url=__rfcModuleUrl"], check=True, capture_output=True, text=True).stdout

	files = {}
	for d in DATA_DIRS:
		for base, _, names in os.walk(os.path.join(site, d)):
			for name in names:
				p = os.path.join(base, name)
				key = os.path.relpath(p, site).replace(os.sep, "/")
				if d == "firmware" and page != "flash" or d.startswith("static/img/") and page != "flash":
					continue
				files[key] = [mimetypes.guess_type(p)[0] or "application/octet-stream", base64.b64encode(read(p, "rb")).decode()]

	# the page's own root is the folder the file is in
	html = html.replace('data-root="../"', 'data-root=""')
	shim = SHIM.replace("__FLASH__", PAGES["flash"]).replace("__CODEPLUG__", PAGES["codeplug"])
	tail = [f'<script type="application/json" id="rfc-files">{json.dumps(files).replace("</", "<\\/")}</script>',
		f"<script>{inline_js(shim)}</script>",
		'<script>var __rfcModuleUrl = new URL("static/js/editor/bundle.js", location.href).href;</script>']
	tail += [f"<script>\n{inline_js(read(p))}\n</script>" for p in classic]
	tail.append(f'<script type="module">\n{inline_js(js)}\n</script>')
	assert "</body>" in html
	html = html.replace("</body>", "\n".join(tail) + "\n</body>")
	with open(os.path.join(out, PAGES[page]), "w", encoding="utf-8") as f:
		f.write(html)


# The HTML version is for people without RadioReference (JARFF v0.9.13): a page opened from disk
# can't reach the web service, so the download screens and the RadioReference lookup are left out of the copy built from
NO_RR = (("static/js/editor/rrpart.js", None, ""),
	 ("static/js/editor/hamtx.js", '\t\t["RadioReference", async () => rrReadLicense(await fccRadioReference(call), call)],\n', ""))


def without_radioreference(site, tmp):
	copy = os.path.join(tmp, "site")
	shutil.copytree(site, copy)
	for name, old, new in NO_RR:
		path = os.path.join(copy, name)
		text = read(path)
		assert old is None or text.count(old) == 1, f"{name}: the RadioReference line moved"
		with open(path, "w", encoding="utf-8") as f:
			f.write(new if old is None else text.replace(old, new))
	return copy


def main():
	ap = argparse.ArgumentParser()
	ap.add_argument("--site", required=True)
	ap.add_argument("--out", required=True)
	ap.add_argument("--esbuild", required=True)
	a = ap.parse_args()
	os.makedirs(a.out, exist_ok=True)
	with tempfile.TemporaryDirectory() as tmp:
		site = without_radioreference(a.site, tmp)
		for page in PAGES:
			build(site, page, a.out, a.esbuild)


if __name__ == "__main__":
	main()
