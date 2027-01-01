#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
"""Sends the same requests to tools/jarff.py and to a test build of the Go program, both pointed at a stand-in
for RadioReference and the FCC, and compares the answers. Needs Go and Python; no internet.

    python3 compare.py SITE_DIR
"""
import http.client, http.server, importlib.util, json, os, re, shutil, subprocess, sys, tempfile, threading, time, urllib.parse, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))


def xml(op, body):
	return f'<?xml version="1.0" encoding="ISO-8859-1"?><E><B><n:{op}Response xmlns:n="u"><return>{body}</return></n:{op}Response></B></E>'


def items(*rows):
	return "".join("<item>" + "".join(f"<{k}>{v}</{k}>" for k, v in r.items()) + "</item>" for r in rows)


ANSWERS = {
	"getUserData": "<username>test</username><subExpireDate>2027-01-01</subExpireDate>",
	"getMode": items({"mode": 1, "modeName": "FMN"}, {"mode": 4, "modeName": "DMR"}),
	"getTag": items({"tagId": 1, "tagDescr": "Law Dispatch"}, {"tagId": 2, "tagDescr": "Fire"}),
	"getZipcodeInfo": "<ctid>9</ctid>",
	"getCountyInfo": "<ctid>9</ctid><countyName>Example</countyName><cats>" + items({"cid": 3, "cName": "Sheriff",
		"subcats": items({"scid": 11, "scName": "Patrol"})}, {"cid": 4, "cName": "Empty"}) + "</cats><trsList>" +
		items({"sid": 7, "sName": "State &amp; County", "sType": 2}) + "</trsList>",
	"getStateInfo": "<countyList>" + items({"ctid": 9, "countyName": "Example"}, {"ctid": 10, "countyName": "Another"}) + "</countyList>",
	"getSubcatFreqs": items({"out": "155.0100", "in": "0", "callsign": "KAA000", "descr": 'Dispatch "A", caf\xe9', "alpha": "SO DISP",
		"tone": "", "mode": 4, "colorCode": 3, "enc": 0, "class": "BM", "tags": items({"tagId": 1})},
		{"out": "460.5", "in": "465.5", "mode": 1, "enc": 2}),
	"getTrsDetails": "<sName>Example P25</sName><sType>2</sType><sFlavor>5</sFlavor><sysid>" + items({"sysid": "1A2", "wacn": "BEE00"}) + "</sysid>",
	"getTrsSites": items({"rfss": 1, "siteNumber": 2, "nac": "293", "siteDescr": "North", "siteCtid": 9,
		"siteFreqs": items({"freq": "851.0125", "use": "A"}, {"freq": "852.5"}, {"freq": "x"})}, {"rfss": "", "siteNumber": "z"}),
	"getTrsTalkgroupCats": items({"tgCid": 1, "tgCname": "Law, county"}),
	"getTrsTalkgroups": items({"tgDec": 101, "tgAlpha": "DISP", "tgDescr": 'Dispatch, "main"', "tgMode": "D", "tgCid": 1, "enc": 0, "tags": items({"tagId": 1})},
		{"tgDec": 2002, "tgAlpha": "TAC", "enc": 2, "tgCid": 9}, {"tgDec": "x"}),
	"getTrsType": items({"sType": 2, "sTypeDescr": "Project 25"}),
	"getTrsFlavor": items({"sFlavor": 5, "sFlavorDescr": "Phase II"}),
	"fccGetCallsign": "<callsign>WQAA000</callsign><licensee>EXAMPLE, PAT</licensee><radioService>ZA</radioService><status>A</status>" +
		"<frequencies>" + items({"freq": "462.550"}) + "</frequencies><locations></locations>",
	"fccGetRadioServiceCode": "<description>General Mobile Radio</description>",
}
REPORT = ('Radio Service: <b> General Mobile Radio (GMRS) [ZA] </b><table><tr><td><a href="x?licKey=42"><b>WQAA000</b></a></td>'
	'<td class="n">EXAMPLE,\n <i>PAT</i></td></tr></table>')
seen = []


class Mock(http.server.BaseHTTPRequestHandler):
	def log_message(self, *a):
		pass

	def answer(self, data, ctype="text/xml", code=200):
		self.send_response(code)
		self.send_header("Content-Type", ctype)
		self.send_header("Content-Length", str(len(data)))
		self.end_headers()
		self.wfile.write(data)

	def do_POST(self):
		body = self.rfile.read(int(self.headers["Content-Length"])).decode()
		if self.path == "/genmen":
			return self.answer(REPORT.encode(), "text/html")
		op = re.search(r"<Body><(\w+)>", body).group(1)
		seen.append(body)
		if "<password>bad</password>" in body:
			return self.answer(b"<E><B><Fault><faultstring>Invalid login</faultstring></Fault></B></E>", code=500)
		self.answer(xml(op, ANSWERS[op]).encode("iso-8859-1"))

	def do_GET(self):
		if self.path.startswith("/city"):
			return self.answer(json.dumps([{"address": {"county": "Example County"}}]).encode(), "application/json")
		self.answer(b"TLE", "text/plain")


def call(port, method, path, body=None, headers=None):
	c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
	c.request(method, path, body, headers or {})
	r = c.getresponse()
	return r.status, r.read()


def serve_python(port, site, mock, home):
	code = f"""
import sys, urllib.request
sys.argv = ["x", "--port", "{port}", "--site", {site!r}, "--no-browser", "--stay"]
real = urllib.request.urlopen
def open_(r, *a, **k):
	for word, path in (("nominatim", "city"), ("amsat.org", "tle")):
		if hasattr(r, "full_url") and word in r.full_url:
			r = "{mock}/" + path
	return real(r, *a, **k)
urllib.request.urlopen = open_
s = open({os.path.join(HERE, '..', 'jarff.py')!r}, encoding="utf-8").read().replace('if __name__ == "__main__":', 'if False:')
g = {{"__file__": {os.path.join(HERE, '..', 'jarff.py')!r}, "__name__": "fork"}}
exec(compile(s, "fork", "exec"), g)
g["RR_URL"] = "{mock}/rr"; g["GENMEN_URL"] = "{mock}/genmen"
g["main"]()
"""
	return subprocess.Popen([sys.executable, "-c", code], env={**os.environ, "HOME": home, "RR_APP_KEY": "testkey"}, stdout=subprocess.DEVNULL)


def main():
	site, tmp = os.path.abspath(sys.argv[1]), tempfile.mkdtemp()
	m = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Mock)
	threading.Thread(target=m.serve_forever, daemon=True).start()
	mock = f"http://127.0.0.1:{m.server_port}"
	for f in os.listdir(HERE):
		if f.endswith(".go") or f == "go.mod":
			shutil.copy(os.path.join(HERE, f), tmp)
	with zipfile.ZipFile(os.path.join(tmp, "site.zip"), "w") as z:
		for base, _, files in os.walk(site):
			for f in files:
				p = os.path.join(base, f)
				z.write(p, os.path.relpath(p, site))
	flags = " ".join(f"-X main.{k}={mock}/{v}" for k, v in (("rrURL", "rr"), ("genmenURL", "genmen"), ("cityURL", "city"), ("amsatURL", "tle")))
	subprocess.check_call([os.environ.get("GO", "go"), "build", "-buildvcs=false", "-ldflags", flags, "-o", "app", "."], cwd=tmp)
	env = {**os.environ, "RR_APP_KEY": "testkey"}
	for d in ("h1", "h2"):
		os.mkdir(os.path.join(tmp, d))
	py = serve_python(8611, site, mock, os.path.join(tmp, "h1"))
	go = subprocess.Popen([os.path.join(tmp, "app"), "--port", "8641", "--no-browser", "--stay"], env={**env, "HOME": os.path.join(tmp, "h2")})
	fails = checks = 0
	try:
		time.sleep(1.5)
		u = {"username": "test", "password": "pw"}
		posts = [("/rr/", {"op": "status"}), ("/rr/", {"op": "check", **u}), ("/rr/", {"op": "check", "username": "test", "password": "bad"}),
			("/rr/", {"op": "zip", "zip": "20500", **u}), ("/rr/", {"op": "county", "ctid": 9, **u}), ("/rr/", {"op": "state", "stid": 11, **u}),
			("/rr/", {"op": "city", "stid": 11, "city": "Example City", "state": "DC", **u}),
			("/rr/", {"op": "freqs", "scids": [11], "names": {"11": "Sheriff - Patrol"}, **u}), ("/rr/", {"op": "talkgroups", "sid": 7, **u}),
			("/rr/", {"op": "trs", "sid": "7", **u}), ("/rr/", {"op": "fcc", "callsign": "wqaa000", **u}), ("/rr/", {"op": "nothing", **u}),
			("/rr/", {"op": "check"}), ("/rr/", {"op": "check", "remember": True, **u}), ("/rr/", {"op": "status"}), ("/rr/", {"op": "check"}),
			("/rr/", {"op": "forget"}), ("/rr/", {"op": "status"}),
			("/__rfc/prefs", {"theme": "navy", "n": 3, "on": True, "no": [1]}), ("/__rfc/admin", {"kind": "status"}),
			("/__rfc/admin", {"kind": "admin", "code": "x"}), ("/__rfc/admin", {"kind": "admin", "code": "x"}),
			("/__rfc/admin", {"kind": "admin", "code": "x"}), ("/__rfc/admin", {"kind": "status"})]
		gets = ["/__rfc/prefs", "/fccgm/?call=WQAA000", "/fccgm/?call=", "/x/?u=http://example.com/", "/x/?u=file:///etc/passwd",
			"/stock/none", "/api/amsat-tle", "/", "/codeplug/", "/codeplug", "/flash/", "/static/css/site.css", "/static/js/editor/app.js",
			"/data/../../etc/passwd", "/%2e%2e/%2e%2e/etc/passwd", "/missing.html"]
		cases = [("POST", p, json.dumps(b)) for p, b in posts] + [("GET", p, None) for p in gets]
		for method, path, body in cases:
			a, b = call(8611, method, path, body), call(8641, method, path, body)
			checks += 1
			try:
				same = a[0] == b[0] and json.loads(a[1]) == json.loads(b[1])
			except ValueError:
				same = a[0] == b[0] and (a[1] == b[1] or a[0] >= 300)
			if not same:
				fails += 1
				print(f"DIFF {method} {path} {body}\n  py {a[0]} {a[1][:600]}\n  go {b[0]} {b[1][:600]}")
		# Another web site, and a name that resolves to this computer, are turned away
		for headers in ({"Origin": "http://evil.example"}, {"Host": "evil.example:8641"}):
			checks += 1
			if call(8641, "POST", "/rr/", json.dumps({"op": "status"}), headers)[0] != 403:
				fails += 1
				print("NOT REFUSED", headers)
		# The request sent to RadioReference is byte for byte the same
		checks += 1
		counts = {s: seen.count(s) for s in seen}
		odd = [s for s, n in counts.items() if n % 2]
		if odd:
			fails += 1
			print("REQUESTS THAT DIFFER:", *odd[:4], sep="\n  ")
	finally:
		py.kill()
		go.kill()
		shutil.rmtree(tmp, ignore_errors=True)
	print(f"{checks} checks, {fails} failed")
	sys.exit(1 if fails else 0)


if __name__ == "__main__":
	main()
