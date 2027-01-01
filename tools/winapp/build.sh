#!/bin/sh
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
# Builds JARFF.exe (Go, and MinGW's windres with its gcc: apt install gcc-mingw-w64-x86-64).
#   build.sh SITE.zip OUT.exe [KEYFILE]
# The key is scrambled into the program; it is never written into the source tree
set -e
[ $# -ge 2 ] || { echo "usage: $0 SITE.zip OUT.exe [KEYFILE]" >&2; exit 2; }
src=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp "$src"/*.go "$src"/go.mod "$tmp"/
cp "$1" "$tmp"/site.zip
out=$(realpath -m "$2")
key=
if [ -n "$3" ]; then
	key=$(python3 -I -c 'import base64, hashlib, sys
pad = hashlib.sha256(b"n5sdd-fork rr key").digest()
text = next(t.strip() for t in open(sys.argv[1], encoding="utf-8") if t.strip() and not t.startswith("#"))
if not text.startswith("x1:"):
    text = "x1:" + base64.b64encode(bytes(b ^ pad[i % 32] for i, b in enumerate(text.encode()))).decode()
print(text)' "$3")
fi
x86_64-w64-mingw32-windres -I "$src" "$src"/app.rc -O coff -o "$tmp"/app_windows_amd64.syso
cd "$tmp"
# -trimpath also keeps the -ldflags (and so the key) out of the build information Go records
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 GOFLAGS=-buildvcs=false ${GO:-go} build -trimpath \
	-ldflags "-s -w -H windowsgui -X main.packagedKey=$key" -o "$out" .
