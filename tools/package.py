#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
# Builds the package folder of JARFF from a built tree (JARFF v0.2.8):
#
#   JARFF.exe     Windows: the editor and installer, nothing else needed (tools/winapp)
#   INSTALL.md
#   HTML version - no RadioReference/   the editor and the installer as one .html file each (tools/singlefile.py)
#   READ ME FIRST - which version.txt   the program or the HTML version (tools/launchers/WHICH-VERSION.txt)
#   program/     jarff.py, site.zip (what the Mac and Linux starters run)
#   firmware/    the images and their checksums
#   launchers/   Mac and Linux starters
#   about/       ABOUT, AUTHORS, CONTRIBUTORS, LICENSE
#   screens/     simulator pictures
#   source/      the patch against upstream and the source tree
#
# Usage: tools/package.py --version v2.8 --rel build/rel --site /tmp/site_out [--key PATH/radioreference.key]
#        --single DIR --out DIR [--zip OUT.zip]
# The application key goes in scrambled; the build stops if it is anywhere in the output as plain text.
import argparse
import glob
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UPSTREAM = "841a760"
THIRD_PARTY_NOTICE = """JARFF is based on RadioFoundry (MIT, see LICENSE, AUTHORS and CONTRIBUTORS).

AnyTone AT-D578UV and AT-D578UVA images:
This product includes baseband processor code developed by RadioFoundry (https://radiofoundry.org).
That SCT3258 boot block is not MIT: Copyright (c) 2026 Spencer Fowler, BSD-3-Clause-Attribution
(LICENSES/BSD-3-Clause-Attribution.txt).

Fonts: Spleen (BSD-2-Clause), JetBrains Mono (OFL-1.1). License texts are in LICENSES.

Third-party code by image family:
"""
BOARDS = ("dm32", "dm1701", "db25d", "d578uv", "d578uva", "dm1801pro", "dm36", "gd88", "gd88b", "md380", "md9600", "mduv380", "rt10")
SCREENS = ("boot", "fork_dual_watch_call", "fork_dual_p25_call", "fork_p25_call", "fork_tx_timer", "home_dmr__navy", "home_fm")


HTML_DIR = "HTML version - no RadioReference"

def zipdir(src, out):
	with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
		for base, dirs, files in os.walk(src):
			dirs.sort()
			for f in sorted(files):
				p = os.path.join(base, f)
				z.write(p, os.path.relpath(p, src))


def zip_package(folder, out):
	# The folder itself is the zip's top entry; the shell scripts keep their execute bit
	top = os.path.dirname(folder)
	with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
		for base, dirs, files in os.walk(folder):
			dirs.sort()
			rel = os.path.relpath(base, top)
			z.write(base, rel + "/")
			for f in sorted(files):
				p = os.path.join(base, f)
				zi = zipfile.ZipInfo.from_file(p, os.path.relpath(p, top))
				zi.compress_type = zipfile.ZIP_DEFLATED
				mode = 0o755 if os.access(p, os.X_OK) else 0o644
				zi.external_attr = (0o100000 | mode) << 16
				with open(p, "rb") as fh:
					z.writestr(zi, fh.read())


def main():
	ap = argparse.ArgumentParser()
	ap.add_argument("--version", required=True)
	ap.add_argument("--rel", required=True)
	ap.add_argument("--site", required=True)
	ap.add_argument("--key")  # packaged scrambled; never in the source, and nowhere in the output as plain text
	ap.add_argument("--single", required=True)  # tools/singlefile.py's folder: the two .html files
	ap.add_argument("--out", required=True)
	ap.add_argument("--zip")
	a = ap.parse_args()
	# What users read describes the software as it is, with no beta history (tools/RELEASE-CHECKLIST.md)
	import glob, re
	root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
	beta = re.compile(r"pre-?release|\bbeta\b|\(v0\.\d", re.I)
	old = [f for pat in ("README.md", "docs/fork/*.md", "docs/user/*.md") for f in glob.glob(os.path.join(root, pat))
	       if beta.search(open(f, encoding="utf-8").read())]
	if old:
		sys.exit("beta or pre-release text in: " + ", ".join(old))
	v = a.version
	name = f"JARFF-{v.replace(' ', '-')}"
	out = os.path.abspath(a.out)
	if os.path.exists(out):
		shutil.rmtree(out)
	L = os.path.join(ROOT, "tools", "launchers")
	d = lambda *p: os.path.join(out, *p)
	for sub in ("program", "firmware", "launchers", "about", "screens", "source", HTML_DIR):
		os.makedirs(d(sub))

	# The editor and the installer as one file each, and the instructions
	for f in sorted(os.listdir(a.single)):
		shutil.copy2(os.path.join(a.single, f), d(HTML_DIR, f))
	with open(os.path.join(L, "INSTALL.md"), encoding="utf-8") as fh:
		text = fh.read().replace("{VERSION}", v)
	with open(d("INSTALL.md"), "w", encoding="utf-8") as fh:
		fh.write(text)

	shutil.copy2(os.path.join(L, "WHICH-VERSION.txt"), d("READ ME FIRST - which version.txt"))

	# every image the site lists must be one the installer offers (flasher/app.js packagedRelease)
	with open(os.path.join(a.site, "data", "releases.json"), encoding="utf-8") as fh:
		listed = json.load(fh)["releases"]
	if not listed or any(not r["version"].startswith("jarff-") for r in listed):
		sys.exit("the site lists no images, or one the installer would not offer (its version must start jarff-)")

	# program/
	shutil.copy2(os.path.join(ROOT, "tools", "jarff.py"), d("program", "jarff.py"))
	zipdir(a.site, d("program", "site.zip"))
	if a.key:
		spec = importlib.util.spec_from_file_location("fork", os.path.join(ROOT, "tools", "jarff.py"))
		fork = importlib.util.module_from_spec(spec)
		spec.loader.exec_module(fork)
		with open(a.key, encoding="utf-8") as fh:
			plain = next(t.strip() for t in fh if t.strip() and not t.startswith("#"))
		with open(d("program", "radioreference.key"), "w", encoding="utf-8") as fh:
			fh.write(fork.key_scramble(plain) + "\n")

	# The Windows program, with the site and the scrambled key inside it
	subprocess.check_call([os.path.join(ROOT, "tools", "winapp", "build.sh"), d("program", "site.zip"),
		d("JARFF.exe")] + ([a.key] if a.key else []))

	# firmware/
	sums = []
	for b in BOARDS:
		files = [(f"rfoundry_{b}.bin", f"{name}-{b}.bin")]
		if b == "db25d":
			files.append(("rfoundry_db25d_install.bin", f"{name}-db25d-install.bin"))
		for src, dst in files:
			shutil.copy2(os.path.join(ROOT, "build", b, src), d("firmware", dst))
	# the hardware versions one image can't serve (board.toml [[build_options]])
	for b in ("md380-vhf", "mduv380-10w"):
		shutil.copy2(os.path.join(ROOT, "build", b, f"rfoundry_{b}.bin"), d("firmware", f"{name}-{b}.bin"))
	for f in sorted(os.listdir(d("firmware"))):
		with open(d("firmware", f), "rb") as fh:
			sums.append(f"{hashlib.sha256(fh.read()).hexdigest()}  {f}\n")
	with open(d("firmware", "SHA256SUMS.txt"), "w") as fh:
		fh.writelines(sums)

	# launchers/
	shutil.copy2(os.path.join(L, "jarff.desktop"), d("launchers", "jarff.desktop"))
	shutil.copytree(os.path.join(L, "launchers-with-a-window"), d("launchers", "launchers-with-a-window"),
		ignore=shutil.ignore_patterns("*.bat"))
	for p in ("launchers/jarff.desktop", "launchers/launchers-with-a-window/Start JARFF (Mac).command",
		  "launchers/launchers-with-a-window/start-jarff.sh"):
		os.chmod(d(p), 0o755)

	# about/
	shutil.copy2(os.path.join(ROOT, "ABOUT-JARFF.md"), d("about", "ABOUT-JARFF.md"))
	for f in ("AUTHORS", "CONTRIBUTORS", "LICENSE"):
		shutil.copy2(os.path.join(ROOT, f), d("about", f))
	# the license texts the firmware's third-party code asks to travel with it, and each image family's list
	shutil.copytree(os.path.join(ROOT, "LICENSES"), d("about", "LICENSES"))
	with open(d("about", "THIRD-PARTY.txt"), "w", encoding="utf-8") as fh:
		fh.write(THIRD_PARTY_NOTICE)
		for p in sorted(glob.glob(os.path.join(ROOT, "platform", "*", "THIRD_PARTY")) + [os.path.join(ROOT, "core", "mbe", "THIRD_PARTY")]):
			if os.path.exists(p):
				with open(p, encoding="utf-8") as src:
					rows = [t for t in src.read().splitlines() if t.strip() and not t.startswith("#")]
				fh.write("\n%s\n%s\n" % (os.path.relpath(os.path.dirname(p), ROOT).replace(os.sep, "/"), "\n".join("  " + r for r in rows)))

	# screens/
	S = os.path.join(ROOT, "docs", "ux", "screens")
	for geom in ("160x128", "240x320i10x5"):
		for s in SCREENS:
			p = os.path.join(S, geom, f"{s}.png")
			if os.path.exists(p):
				shutil.copy2(p, d("screens", f"{geom}_{s}.png"))
	if os.path.exists(os.path.join(S, "boot-picture-example.png")):
		shutil.copy2(os.path.join(S, "boot-picture-example.png"), d("screens", "boot-picture-example.png"))

	# source/
	with open(d("source", f"{name}.patch"), "wb") as fh:
		# one diff of the tree against upstream, not the commits: what the source is now, without earlier versions' text
		fh.write(subprocess.check_output(["git", "-C", ROOT, "diff", "--binary", UPSTREAM, "HEAD"]))
	subprocess.check_call(["git", "-C", ROOT, "archive", "--format=zip", "-o", d("source", f"{name}-src.zip"), "HEAD"])
	if a.key:
		with open(a.key, encoding="utf-8") as fh:
			keys = [t.strip().encode() for t in fh if t.strip() and not t.startswith("#")]
		for top, _, files in os.walk(out):
			for f in files:
				path = os.path.join(top, f)
				with open(path, "rb") as fh:
					blobs = [fh.read()]
				if zipfile.is_zipfile(path):
					with zipfile.ZipFile(path) as z:
						blobs += [z.read(n) for n in z.namelist()]
				if any(k in b for k in keys for b in blobs):
					sys.exit(f"the application key is in {os.path.relpath(path, out)}")

	if a.zip:
		zip_package(out, a.zip)
	print(out)


if __name__ == "__main__":
	main()
