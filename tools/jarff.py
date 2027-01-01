#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
# Windows uses tools/winapp instead, a port of this: keep the two in step (tools/winapp/compare.py checks)
"""JARFF launcher: the web installer and the Codeplug Editor on this computer, and the RadioReference
download for the editor.

    python3 jarff.py [--port 8000] [--site DIR] [--no-browser]

Serves the built site (default: the "site" folder beside this file) on http://localhost:PORT only, opens it in the
browser, and answers the editor's RadioReference requests at /rr/ by calling the RadioReference SOAP web service.
Chrome or Edge is needed for USB and serial (the installer and the editor's Read/Write); they allow them on localhost.

RadioReference: the service needs an application key (this program's, from radioreference.key beside this file or
the RR_APP_KEY environment variable) and a premium subscriber's user name and password, which the editor sends with
each request. This program never stores them; they go only to api.radioreference.com over HTTPS.

Python 3.8 or later, nothing else to install.
"""
VERSION = "v1.0 RC1"		# v0.x until the release candidate (v0.2.9 ... v0.5.4); then whole numbers for large changes, decimals for small

import hashlib
import base64
import argparse
import concurrent.futures
import csv
import functools
import http.client
import http.server
import io
import json
import os
import posixpath
import re
import socket
import socketserver
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
import zipfile
import zlib
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape

HERE = os.path.dirname(os.path.abspath(__file__))
RR_URL = "https://api.radioreference.com/soap2/"
RR_VERSION = "18"
RR_TIMEOUT = 60


# --- RadioReference SOAP ---

class RRError(Exception):
	pass


# A packaged key is scrambled ("x1:..."), which only stops casual reading: the program has to be able to undo it
def key_scramble(text):
	pad = hashlib.sha256(b"n5sdd-fork rr key").digest()
	return "x1:" + base64.b64encode(bytes(b ^ pad[i % 32] for i, b in enumerate(text.encode()))).decode()


def key_plain(line):
	if not line.startswith("x1:"):
		return line
	pad = hashlib.sha256(b"n5sdd-fork rr key").digest()
	return bytes(b ^ pad[i % 32] for i, b in enumerate(base64.b64decode(line[3:]))).decode()


def app_key():
	k = os.environ.get("RR_APP_KEY", "").strip()
	if k:
		return k
	# beside this file, else the user's own folder (packages never carry the key)
	for path in (os.path.join(HERE, "radioreference.key"),
			os.path.join(os.path.expanduser("~"), ".rfclassic", "radioreference.key")):
		if not os.path.exists(path):
			continue
		with open(path, encoding="utf-8") as f:
			for line in f:
				line = line.strip()
				if line and not line.startswith("#"):
					return key_plain(line)
	return ""


def soap(op, params, user, password):
	"""Call op with params (an ordered list of (name, value)); the result element as Python data"""
	key = app_key()
	if not key:
		raise RRError("No RadioReference application key (radioreference.key or RR_APP_KEY)")
	# None: an empty element, the service's "all" (as the getMode and getTag lists are asked for)
	parts = "".join(f"<{n}/>" if v is None else f"<{n}>{escape(str(v))}</{n}>" for n, v in params)
	auth = (f"<authInfo><appKey>{escape(key)}</appKey><username>{escape(user)}</username>"
		f"<password>{escape(password)}</password><version>{RR_VERSION}</version><style>doc</style></authInfo>")
	body = f'<?xml version="1.0" encoding="UTF-8"?><Envelope><Header/><Body><{op}>{parts}{auth}</{op}></Body></Envelope>'
	req = urllib.request.Request(RR_URL, data=body.encode("utf-8"), method="POST", headers={
		"Content-Type": "text/xml;charset=UTF-8", "User-Agent": "JARFF/1"})
	try:
		with urllib.request.urlopen(req, timeout=RR_TIMEOUT) as r:
			text = r.read()
	except urllib.error.HTTPError as e:
		text = e.read()
		if not text:
			raise RRError(f"RadioReference answered HTTP {e.code}")
	except OSError as e:
		raise RRError(f"Couldn't reach RadioReference: {e}")
	root = ET.fromstring(text)
	for el in root.iter():
		if el.tag.split("}")[-1] == "Fault":
			fs = next((c.text for c in el.iter() if c.tag.split("}")[-1] == "faultstring"), None)
			raise RRError(fs or "RadioReference refused the request")
	for el in root.iter():
		if el.tag.split("}")[-1] == op + "Response":
			ret = next(iter(el), None)
			return to_py(ret) if ret is not None else None
	raise RRError("Unexpected answer from RadioReference")


def to_py(el):
	kids = list(el)
	if not kids:
		return (el.text or "").strip()
	if all(k.tag.split("}")[-1] == "item" for k in kids):
		return [to_py(k) for k in kids]
	return {k.tag.split("}")[-1]: to_py(k) for k in kids}


def as_list(x):
	if x is None or x == "":
		return []
	return x if isinstance(x, list) else [x]


_cache = {}

# The RadioReference login the user chose to keep: in their own profile folder (not the package's, which they may pass
# on), readable by their account only
LOGIN_FILE = os.path.join(os.path.expanduser("~"), ".rfclassic", "rr-login.json")


def login_load():
	try:
		with open(LOGIN_FILE, encoding="utf-8") as f:
			d = json.load(f)
		return d.get("username", ""), d.get("password", "")
	except (OSError, ValueError):
		return "", ""


def login_save(user, pw):
	os.makedirs(os.path.dirname(LOGIN_FILE), exist_ok=True)
	fd = os.open(LOGIN_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
	with os.fdopen(fd, "w", encoding="utf-8") as f:
		json.dump({"username": user, "password": pw}, f)
	try:
		os.chmod(LOGIN_FILE, 0o600)
	except OSError:
		pass


def login_forget():
	try:
		os.remove(LOGIN_FILE)
	except OSError:
		pass


def cached(name, fn):
	if name not in _cache:
		_cache[name] = fn()
	return _cache[name]


def modes(user, pw):
	return cached("modes", lambda: {str(m.get("mode")): m.get("modeName", "") for m in as_list(soap("getMode", [("mode", None)], user, pw)) if isinstance(m, dict)})


def tags(user, pw):
	return cached("tags", lambda: {str(t.get("tagId")): t.get("tagDescr", "") for t in as_list(soap("getTag", [("id", None)], user, pw)) if isinstance(t, dict)})


def county(ctid, user, pw):
	c = soap("getCountyInfo", [("ctid", int(ctid))], user, pw)
	if not isinstance(c, dict):
		raise RRError("County not found")
	cats = []
	for cat in as_list(c.get("cats")):
		if not isinstance(cat, dict):
			continue
		subs = [{"scid": int(s["scid"]), "name": s.get("scName", "")} for s in as_list(cat.get("subcats")) if isinstance(s, dict) and s.get("scid")]
		if subs:
			cats.append({"cid": int(cat.get("cid") or 0), "name": cat.get("cName", ""), "subcats": subs})
	trs = [{"sid": int(t["sid"]), "name": t.get("sName", ""), "type": t.get("sType", "")} for t in as_list(c.get("trsList")) if isinstance(t, dict) and t.get("sid")]
	return {"ctid": int(c.get("ctid") or ctid), "name": c.get("countyName", ""), "cats": cats, "trs": trs}


def _county_key(name):
	n = " ".join(str(name or "").lower().replace(".", "").split())
	for w in (" county", " parish", " borough", " census area", " municipality", " city and borough"):
		if n.endswith(w):
			n = n[: -len(w)]
	return n.removeprefix("city of ").strip()


def state_counties(stid, user, pw):
	"""A state's counties (RadioReference's state IDs are the US FIPS state codes): [{ctid, name}] by name"""
	def get():
		st = soap("getStateInfo", [("stid", int(stid))], user, pw)
		out = []
		# Wherever the list sits in the answer: every element with a county ID and a name
		def walk(x):
			if isinstance(x, dict):
				if x.get("ctid") and (x.get("countyName") or x.get("name")):
					out.append({"ctid": int(x["ctid"]), "name": x.get("countyName") or x.get("name")})
				for v in x.values():
					walk(v)
			elif isinstance(x, list):
				for v in x:
					walk(v)
		walk(st)
		seen, res = set(), []
		for c in sorted(out, key=lambda c: c["name"].lower()):
			if c["ctid"] not in seen:
				seen.add(c["ctid"])
				res.append(c)
		if not res:
			raise RRError("No counties found for that state")
		return res
	return cached(f"state{int(stid)}", get)


def city_county(city, state):
	"""The county a US city is in, from OpenStreetMap's geocoder (Nominatim): its name, or "" """
	from urllib.parse import urlencode
	q = urlencode({"city": city, "state": state, "country": "us", "format": "jsonv2", "addressdetails": 1, "limit": 3})
	req = urllib.request.Request("https://nominatim.openstreetmap.org/search?" + q, headers={
		"User-Agent": "JARFF/1 (radio programming software; city to county lookup)"})
	try:
		with urllib.request.urlopen(req, timeout=20) as r:
			hits = json.loads(r.read())
	except (OSError, ValueError):
		return ""
	for h in hits if isinstance(hits, list) else []:
		a = h.get("address") or {}
		# An independent city (Virginia's, Baltimore, St. Louis) has no county: the city is the county-level place
		c = a.get("county") or (a.get("city", "") + " city" if a.get("city") else "")
		if c:
			return c
	return ""


def freqs_csv(scids, names, user, pw):
	"""Frequencies of subcategories as RadioReference's frequency CSV (the editor's import reads it)"""
	md, tg = modes(user, pw), tags(user, pw)
	out = io.StringIO()
	w = csv.writer(out, quoting=csv.QUOTE_ALL, lineterminator="\n")
	w.writerow(["Frequency Output", "Frequency Input", "FCC Callsign", "Agency/Category", "Description", "Alpha Tag",
		"PL Tone", "Mode", "Class Station Use", "Tag"])
	skipped = 0
	for scid in scids:
		for f in as_list(soap("getSubcatFreqs", [("scid", int(scid))], user, pw)):
			if not isinstance(f, dict):
				continue
			if str(f.get("enc", "0")) == "2":
				skipped += 1	# fully encrypted: nothing to hear
				continue
			mode = md.get(str(f.get("mode", "")), str(f.get("mode", "")))
			tone = f.get("tone", "")
			if not tone and f.get("colorCode") not in (None, "", "0") and "DMR" in mode.upper():
				tone = "CC" + str(f.get("colorCode"))
			tagnames = []
			for t in as_list(f.get("tags")):
				tid = str(t.get("tagId")) if isinstance(t, dict) else str(t)
				tagnames.append((t.get("tagDescr") if isinstance(t, dict) else None) or tg.get(tid, ""))
			w.writerow([f.get("out", ""), f.get("in", ""), f.get("callsign", ""), names.get(str(scid), ""), f.get("descr", ""),
				f.get("alpha", ""), tone, mode, f.get("class", ""), ", ".join(x for x in tagnames if x)])
	return out.getvalue(), skipped


def talkgroups_csv(sid, user, pw):
	"""A trunked system's talkgroups as RadioReference's talkgroup CSV"""
	tg = tags(user, pw)
	cats = {str(c.get("tgCid")): c.get("tgCname", "") for c in as_list(soap("getTrsTalkgroupCats", [("sid", int(sid))], user, pw)) if isinstance(c, dict)}
	out = io.StringIO()
	w = csv.writer(out, lineterminator="\n")
	w.writerow(["Decimal", "Hex", "Alpha Tag", "Mode", "Description", "Tag", "Category"])
	for t in as_list(soap("getTrsTalkgroups", [("sid", int(sid)), ("tgCid", 0), ("tgTag", 0), ("tgDec", 0)], user, pw)):
		if not isinstance(t, dict) or not str(t.get("tgDec", "")).isdigit():
			continue
		dec = int(t["tgDec"])
		mode = t.get("tgMode", "D") or "D"
		if str(t.get("enc", "0")) == "2" and "E" not in mode:
			mode += "E"
		tagnames = []
		for x in as_list(t.get("tags")):
			tid = str(x.get("tagId")) if isinstance(x, dict) else str(x)
			tagnames.append((x.get("tagDescr") if isinstance(x, dict) else None) or tg.get(tid, ""))
		w.writerow([dec, format(dec, "x"), t.get("tgAlpha", ""), mode, t.get("tgDescr", ""), ", ".join(x for x in tagnames if x),
			cats.get(str(t.get("tgCid")), "")])
	return out.getvalue()


def types(user, pw):
	return cached("types", lambda: {str(t.get("sType")): t.get("sTypeDescr", "") for t in as_list(soap("getTrsType", [("id", None)], user, pw)) if isinstance(t, dict)})


def flavors(user, pw):
	return cached("flavors", lambda: {str(t.get("sFlavor")): t.get("sFlavorDescr", "") for t in as_list(soap("getTrsFlavor", [("id", None)], user, pw)) if isinstance(t, dict)})


def trs(sid, user, pw):
	"""A trunked system: its type, IDs, sites with their frequencies, and talkgroups, for the editor's system builder"""
	d = soap("getTrsDetails", [("sid", int(sid))], user, pw)
	if not isinstance(d, dict):
		raise RRError("System not found")
	ids = [{"sysid": x.get("sysid", ""), "wacn": x.get("wacn", "")} for x in as_list(d.get("sysid")) if isinstance(x, dict)]
	sites = []
	for st in as_list(soap("getTrsSites", [("sid", int(sid))], user, pw)):
		if not isinstance(st, dict):
			continue
		freqs = []
		for f in as_list(st.get("siteFreqs")):
			if isinstance(f, dict) and f.get("freq"):
				try:
					freqs.append({"hz": round(float(f["freq"]) * 1e6), "use": (f.get("use") or "").lower()})
				except ValueError:
					pass
		def num(v, base=10):
			try:
				return int(str(v), base)
			except ValueError:
				return None
		sites.append({"rfss": num(st.get("rfss", "")), "site": num(st.get("siteNumber", "")), "nac": num(st.get("nac", ""), 16),
			"name": st.get("siteDescr", ""), "county": str(st.get("siteCtid", "")), "freqs": freqs})
	tg = tags(user, pw)
	cats = {str(c.get("tgCid")): c.get("tgCname", "") for c in as_list(soap("getTrsTalkgroupCats", [("sid", int(sid))], user, pw)) if isinstance(c, dict)}
	tgs = []
	for t in as_list(soap("getTrsTalkgroups", [("sid", int(sid)), ("tgCid", 0), ("tgTag", 0), ("tgDec", 0)], user, pw)):
		if not isinstance(t, dict) or not str(t.get("tgDec", "")).isdigit():
			continue
		tagnames = []
		for x in as_list(t.get("tags")):
			tid = str(x.get("tagId")) if isinstance(x, dict) else str(x)
			tagnames.append((x.get("tagDescr") if isinstance(x, dict) else None) or tg.get(tid, ""))
		tgs.append({"id": int(t["tgDec"]), "name": t.get("tgAlpha", ""), "desc": t.get("tgDescr", ""), "cat": cats.get(str(t.get("tgCid")), ""),
			"tag": ", ".join(x for x in tagnames if x), "enc": str(t.get("enc", "0")) != "0" or "E" in str(t.get("tgMode", ""))})
	ty = types(user, pw).get(str(d.get("sType", "")), "")
	fl = flavors(user, pw).get(str(d.get("sFlavor", "")), "")
	return {"sid": int(sid), "name": d.get("sName", ""), "type": ty, "flavor": fl, "ids": ids, "sites": sites, "talkgroups": tgs}


def rr_call(req):
	res = rr_call1(req)
	# Kept for next time when the user asked and the service took the login
	if req.get("remember") and req.get("op") not in ("status", "forget") and req.get("password"):
		login_save(req.get("username", ""), req["password"])
	return res


def rr_call1(req):
	op = req.get("op")
	if op == "status":
		saved, _ = login_load()
		return {"key": bool(app_key()), "saved": saved}
	if op == "forget":
		login_forget()
		return {}
	user, pw = req.get("username", ""), req.get("password", "")
	if not pw:
		su, sp = login_load()
		if su and (not user or user == su):
			user, pw = su, sp
	if not user or not pw:
		raise RRError("Enter your RadioReference user name and password")
	if op == "check":
		u = soap("getUserData", [], user, pw)
		return {"user": u if isinstance(u, dict) else {}}
	if op == "zip":
		z = soap("getZipcodeInfo", [("zipcode", int(req["zip"]))], user, pw)
		if not isinstance(z, dict) or not z.get("ctid"):
			raise RRError("ZIP code not found")
		return county(z["ctid"], user, pw)
	if op == "county":
		return county(req["ctid"], user, pw)
	if op == "state":
		return {"counties": state_counties(req["stid"], user, pw)}
	if op == "city":
		# City and state: the city's county by the geocoder, matched to the state's county list; when it can't be
		# matched, the list for the user to pick from
		counties = state_counties(req["stid"], user, pw)
		name = city_county(str(req.get("city", ""))[:80], str(req.get("state", ""))[:40])
		key = _county_key(name)
		hit = None
		if key:
			hit = next((c for c in counties if _county_key(c["name"]) == key), None) or \
				next((c for c in counties if _county_key(c["name"]) == key.removesuffix(" city")), None)
		if hit:
			return {**county(hit["ctid"], user, pw), "via": name}
		return {"counties": counties, "guess": name}
	if op == "freqs":
		text, skipped = freqs_csv(req["scids"], req.get("names", {}), user, pw)
		return {"csv": text, "encrypted": skipped}
	if op == "talkgroups":
		return {"csv": talkgroups_csv(req["sid"], user, pw)}
	if op == "trs":
		return trs(req["sid"], user, pw)
	if op == "fcc":
		# A call sign's FCC license from RadioReference's copy of the FCC database (fccGetCallsign): the GMRS check
		# when the FCC's own servers turn this computer away (JARFF v0.2.8)
		cs = re.sub(r"[^A-Z0-9]", "", str(req.get("callsign", "")).upper())[:10]
		if not cs:
			raise RRError("No call sign")
		d = soap("fccGetCallsign", [("callsign", cs)], user, pw)
		if not isinstance(d, dict):
			return {"found": False}
		def flat(x):
			if isinstance(x, dict):
				return " ".join(flat(v) for v in x.values())
			if isinstance(x, list):
				return " ".join(flat(v) for v in x)
			return str(x or "")
		keep = ("licensee", "callsign", "status", "grantDate", "radioService", "notes")
		out = {"found": bool(flat(d.get("callsign")).strip()), **{k: flat(d.get(k)).strip() for k in keep}}
		# The licensed frequencies, as text: GMRS shows in its 462/467 MHz channels when the service field doesn't say
		out["frequencies"] = flat(d.get("frequencies"))[:4000]
		# The radio service is a code (RadioReference's FccRadioServiceCode): its description too, from
		# fccGetRadioServiceCode, so "ZA" or another code reads as "General Mobile Radio" (v0.3)
		code = out["radioService"]
		if code and len(code) <= 8:
			try:
				sd = soap("fccGetRadioServiceCode", [("code", code)], user, pw)
				desc = flat(sd.get("description") if isinstance(sd, dict) else sd).strip()
				if desc:
					out["radioService"] = f"{code} - {desc}"
			except RRError:
				pass
		out["locations"] = flat(d.get("locations"))[:2000]
		# The whole record as text, and its field names: the service may be under another name (v0.2.10)
		out["all"] = flat(d)[:6000]
		out["fields"] = sorted(d.keys())[:40]
		print(f"RadioReference fccGetCallsign {cs}: fields {', '.join(out['fields'])}; service {out['radioService']!r}", flush=True)
		return out
	raise RRError("Unknown request")


# --- Lists the editor reads from other sites (they send no CORS headers): only these hosts ---

RELAY_HOSTS = {"api.brandmeister.network", "www.pistar.uk", "pistar.uk", "tgif.network", "database.radioid.net", "radioid.net", "callook.info",
	       "data.fcc.gov", "www.amsat.org", "amsat.org"}	# data.fcc.gov: the GMRS license check (FCC License View API)
RELAY_MAX = 64 << 20
BROWSER_UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
	"Chrome/131.0.0.0 Safari/537.36")
_relay = {}


def relay(url):
	from urllib.parse import urlparse
	u = urlparse(url)
	if u.scheme not in ("http", "https") or u.hostname not in RELAY_HOSTS:
		raise RRError("Not a list this program fetches")
	hit = _relay.get(url)
	if hit and time.time() - hit[0] < 3600:
		return hit[1], hit[2]
	headers = {"User-Agent": "JARFF/1"}
	if u.hostname.endswith("fcc.gov"):
		# The FCC's sites turn away requests that don't look like a browser's
		headers = {"User-Agent": BROWSER_UA, "Accept": "application/json, text/javascript, */*;q=0.1",
			"Accept-Language": "en-US,en;q=0.9", "Referer": "https://www.fcc.gov/"}
	req = urllib.request.Request(url, headers=headers)
	try:
		with urllib.request.urlopen(req, timeout=60) as r:
			data, ctype = r.read(RELAY_MAX + 1), r.headers.get("Content-Type", "application/octet-stream")
	except urllib.error.HTTPError as e:
		raise RRError(f"{u.hostname} answered {e.code} {e.reason}")
	except OSError as e:
		raise RRError(f"Couldn't reach {u.hostname}: {getattr(e, 'reason', e)}")
	if len(data) > RELAY_MAX:
		raise RRError("Too large")
	_relay[url] = (time.time(), data, ctype)
	return data, ctype


# --- The FCC's "Current Licenses by Callsign" report (General Menu Reports), for the GMRS check (v0.4) ---

# The same page anyone can use at fjallfoss.fcc.gov: it lists only current licenses, each under its radio service
# ("General Mobile Radio (GMRS) [ZA]"). The FCC's data API turns some computers away; this report doesn't
GENMEN_URL = "https://fjallfoss.fcc.gov/General_Menu_Reports/call_out.cfm"


def genmen_parse(html, call):
	"""The report's page as {found, nomatch, licenses: [{service, code, callsign, licensee, licKey}]}"""
	call = call.upper()
	out = {"found": False, "nomatch": bool(re.search(r"No Match for this Callsign", html, re.I)), "licenses": []}
	# Each service's table: a heading naming the service, then one row per license
	parts = re.split(r"Radio Service:\s*<b>", html, flags=re.I)
	for part in parts[1:]:
		m = re.match(r"\s*(.*?)\s*</b>", part, re.S)
		svc = re.sub(r"\s+", " ", m.group(1)).strip() if m else ""
		code = (re.search(r"\[([A-Z0-9]{1,4})\]\s*$", svc) or [None, ""])[1]
		for row in re.finditer(r"licKey=(\d+)[^>]*>\s*<b>\s*([A-Z0-9]+)\s*</b>\s*</a>\s*</td>\s*<td[^>]*>(.*?)</td>", part, re.I | re.S):
			if row.group(2).upper() != call:
				continue
			name = re.sub(r"<[^>]+>|\s+", " ", row.group(3)).strip()
			out["licenses"].append({"service": svc, "code": code, "callsign": row.group(2).upper(), "licensee": name, "licKey": row.group(1)})
	out["found"] = bool(out["licenses"])
	return out


def genmen(call):
	cs = re.sub(r"[^A-Z0-9]", "", str(call).upper())[:10]
	if not cs:
		raise RRError("No call sign")
	body = urllib.parse.urlencode({"callsign": cs, "sortstring": ", callsign, lic_name"}).encode()
	req = urllib.request.Request(GENMEN_URL, data=body, headers={"User-Agent": BROWSER_UA,
		"Content-Type": "application/x-www-form-urlencoded", "Accept": "text/html,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9",
		"Referer": "https://fjallfoss.fcc.gov/General_Menu_Reports/callsign.cfm"})
	try:
		with urllib.request.urlopen(req, timeout=45) as r:
			html = r.read(2_000_000).decode("utf-8", "replace")
	except urllib.error.HTTPError as e:
		raise RRError(f"fjallfoss.fcc.gov answered {e.code} {e.reason}")
	except OSError as e:
		raise RRError(f"Couldn't reach fjallfoss.fcc.gov: {getattr(e, 'reason', e)}")
	out = genmen_parse(html, cs)
	if not out["found"] and not out["nomatch"]:
		raise RRError("fjallfoss.fcc.gov sent a page this program can't read")
	print(f"FCC license report {cs}: " + ("; ".join(f"{l['service']}" for l in out["licenses"]) or "no match"), flush=True)
	return out


# --- The radio's factory firmware, downloaded for the installer (JARFF v0.2.10) ---

# Only these files, from the makers' own download pages (and, for the DM-1701, which neither maker posts any more, a
# community archive pinned to one commit and checked by SHA-256). The installer then identifies the file by its
# SHA-256, as any stock file the user picks, and takes the codec only from a build it has a map for. Nothing is shipped
# in this package; the file is kept in ~/.rfclassic/stock after the first download
_DM1701 = "https://raw.githubusercontent.com/daniel5600/BAOFENG-DM1701-Original-Firmware/0641fd3da487e3a44525c6bf7531af2fc84c90bd/"
STOCK_FILES = {
	"dm32": {"url": "https://baofeng.s3.amazonaws.com/Baofeng_DM-32UV_Firmware_v1.01.048.zip",
		"name": "Baofeng_DM-32UV_Firmware_v1.01.048.zip", "sha256": None},
	"dm1701": {"url": _DM1701 + "DM-1701(CSV)-V02.06.bin", "name": "DM-1701(CSV)-V02.06.bin",
		"sha256": "0314efd4c62625661a2d693261ae682dff8a1b075a30620f3dbda4be065de32d"},
	"dm1701-nocsv": {"url": _DM1701 + "DM-1701(noCSV)-V02.06.bin", "name": "DM-1701(noCSV)-V02.06.bin",
		"sha256": "4230c8d0aabf15f3f165c29a118a5f8f9b906a2d9b7d215c1d8a7bc0e3978bd9"},
	"db25d": {"url": "https://radioddity.s3.amazonaws.com/2025-02-10_DB25-D_firmware_update_release_2025-02-10.zip",
		"name": "2025-02-10_DB25-D_firmware_update_release_2025-02-10.zip", "sha256": None},
}
STOCK_MAX = 64 << 20
STOCK_DIR = os.path.join(os.path.expanduser("~"), ".rfclassic", "stock")


def stock_file(key):
	import hashlib
	f = STOCK_FILES.get(key)
	if f is None:
		raise RRError("No factory firmware download for this radio")
	path = os.path.join(STOCK_DIR, f["name"])
	if os.path.isfile(path):
		with open(path, "rb") as fh:
			data = fh.read()
		if not f["sha256"] or hashlib.sha256(data).hexdigest() == f["sha256"]:
			return f["name"], data
	req = urllib.request.Request(f["url"], headers={"User-Agent": BROWSER_UA, "Accept": "*/*"})
	host = urllib.parse.urlparse(f["url"]).hostname
	try:
		with urllib.request.urlopen(req, timeout=120) as r:
			data = r.read(STOCK_MAX + 1)
	except urllib.error.HTTPError as e:
		raise RRError(f"{host} answered {e.code} {e.reason}")
	except OSError as e:
		raise RRError(f"Couldn't reach {host}: {getattr(e, 'reason', e)}")
	if len(data) > STOCK_MAX:
		raise RRError("Too large")
	if f["sha256"] and hashlib.sha256(data).hexdigest() != f["sha256"]:
		raise RRError(f"The file from {host} isn't the one expected (its SHA-256 differs)")
	try:
		os.makedirs(STOCK_DIR, exist_ok=True)
		with open(path, "wb") as fh:
			fh.write(data)
	except OSError:
		pass	# not kept; used this time
	print(f"Factory firmware for {key}: {f['name']} ({len(data)} bytes) from {host}", flush=True)
	return f["name"], data


# --- Staying open only while a page is ---

# Each page this program serves (the script below, added to every page) says it is open (/__rfc/alive, every 10 s,
# with an ID of its own) and that it closed (/__rfc/bye, as the tab closes or leaves the site). The program stops
# GRACE_S after the last page closed, so closing the browser tab closes this window too; a page moving to another of
# this site's pages comes back within that. A page gone without a word (the browser crashed) counts as closed after
# IDLE_S without a ping (a tab in the background pings as seldom as once a minute); none ever opened: FIRST_S.
# --stay keeps it running until its window is closed
GRACE_S, IDLE_S, FIRST_S = 5, 150, 300
_pages = {}		# page ID: the last ping
_alive = {"first": None, "last": None, "bye": None}
_pages_lock = threading.Lock()
PAGE_SCRIPT = (b'<script>(()=>{const id=Math.random().toString(36).slice(2)+Date.now().toString(36);'
	b'const p=()=>fetch("/__rfc/alive",{method:"POST",body:id,keepalive:true}).catch(()=>{});'
	b'const bye=()=>{try{navigator.sendBeacon("/__rfc/bye",id)}catch(e){}};'
	b'p();setInterval(p,10000);addEventListener("pagehide",bye);addEventListener("pageshow",e=>{if(e.persisted)p()});'
	b'})();</script>')


def page_alive(pid):
	now = time.time()
	with _pages_lock:
		_pages[pid[:40] or "?"] = now
		_alive["first"] = _alive["first"] or now
		_alive["last"] = now


def page_bye(pid):
	with _pages_lock:
		if _pages.pop(pid[:40] or "?", None) is not None:
			_alive["bye"] = time.time()


def idle_watch(srv):
	start = time.time()
	while True:
		time.sleep(1)
		now = time.time()
		with _pages_lock:
			for pid, last in list(_pages.items()):
				if now - last > IDLE_S:
					del _pages[pid]
					_alive["bye"] = now
			empty = not _pages
			never = _alive["first"] is None
			bye = _alive["bye"]
		if empty and ((never and now - start > FIRST_S) or (not never and bye is not None and now - bye >= GRACE_S)):
			print("The last page was closed: stopping.")
			srv.shutdown()
			return


# --- The web server ---

# The site's file types, so no lookup in Windows' registry is needed (mimetypes.guess_type reads all of it the
# first time, which takes seconds on some computers)
LOCAL_TYPES = {".html": "text/html", ".htm": "text/html", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg",
	".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".txt": "text/plain",
	".md": "text/markdown", ".xml": "application/xml", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf",
	".bin": "application/octet-stream", ".zip": "application/zip", ".pdf": "application/pdf", ".csv": "text/csv",
	".webmanifest": "application/manifest+json", ".map": "application/json", ".yaml": "text/yaml", ".yml": "text/yaml"}


class Handler(http.server.SimpleHTTPRequestHandler):
	extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".mjs": "text/javascript",
		".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml"}

	def log_message(self, fmt, *args):
		pass

	def end_headers(self):
		self.send_header("Cache-Control", "no-store")
		super().end_headers()

	def do_GET(self):
		if self.path.startswith("/__rfc/ping"):
			return self.small(200, PING_ID.encode("utf-8"), "text/plain")
		# The satellite page's orbit data (Tools > Satellite TLE Update): AMSAT's daily bulletin, which RadioFoundry's
		# own web site serves at this address; here the launcher fetches it, so the update works from this package
		if self.path.startswith("/api/amsat-tle"):
			try:
				req = urllib.request.Request("https://www.amsat.org/tle/daily-bulletin.txt",
					headers={"User-Agent": "JARFF/1", "Accept": "text/plain"})
				with urllib.request.urlopen(req, timeout=30) as r:
					data = r.read(1_000_001)
			except OSError as e:
				return self.small(502, f"AMSAT unreachable: {e}".encode("utf-8"), "text/plain")
			return self.small(200, data, "text/plain; charset=utf-8")
		if self.path.startswith("/__rfc/prefs"):
			return self.small(200, json.dumps(prefs_read()).encode("utf-8"), "application/json")
		if self.path.startswith("/stock/"):
			key = self.path[len("/stock/"):].split("?")[0].strip("/")
			try:
				name, data = stock_file(key)
			except RRError as e:
				return self.small(502, str(e).encode("utf-8"), "text/plain")
			self.send_response(200)
			self.send_header("Content-Type", "application/octet-stream")
			self.send_header("X-File-Name", urllib.parse.quote(name))
			self.send_header("Content-Length", str(len(data)))
			self.end_headers()
			self.wfile.write(data)
			return
		if self.path.startswith("/fccgm/"):
			from urllib.parse import urlparse, parse_qs
			try:
				out = genmen(parse_qs(urlparse(self.path).query).get("call", [""])[0])
			except RRError as e:
				return self.small(502, str(e).encode("utf-8"), "text/plain")
			return self.small(200, json.dumps(out).encode("utf-8"), "application/json")
		if self.path.startswith("/x/"):
			from urllib.parse import urlparse, parse_qs
			url = parse_qs(urlparse(self.path).query).get("u", [""])[0]
			try:
				data, ctype = relay(url)
			except RRError as e:
				return self.small(502, str(e).encode("utf-8"), "text/plain")
			return self.small(200, data, ctype)
		# A file of the site; a page gets the script that keeps this program running while it is open
		url_path = urllib.parse.unquote(self.path.split("?")[0].split("#")[0])
		site = self.server.site
		rel = posixpath.normpath(url_path).lstrip("/")
		rel = "" if rel == "." else rel
		if site.isdir(rel):
			if not url_path.endswith("/"):
				self.send_response(301)
				self.send_header("Location", url_path + "/")
				self.end_headers()
				return
			rel = posixpath.join(rel, "index.html")
		body = site.read(rel)
		if body is None:
			return self.small(404, b"Not found", "text/plain")
		if rel.endswith(".html"):
			i = body.rfind(b"</body>")
			body = body[:i] + PAGE_SCRIPT + body[i:] if i >= 0 else body + PAGE_SCRIPT
			return self.small(200, body, "text/html; charset=utf-8")
		ctype = self.extensions_map.get(posixpath.splitext(rel)[1].lower()) or LOCAL_TYPES.get(posixpath.splitext(rel)[1].lower()) \
			or "application/octet-stream"
		return self.small(200, body, ctype)

	def do_HEAD(self):
		self.send_response(200 if self.server.site.read(urllib.parse.unquote(self.path.split("?")[0]).lstrip("/")
			or "index.html") is not None else 404)
		self.end_headers()

	def small(self, code, body, ctype):
		self.send_response(code)
		self.send_header("Content-Type", ctype)
		self.send_header("Content-Length", str(len(body)))
		self.end_headers()
		self.wfile.write(body)

	def do_POST(self):
		# Another copy of this program (a newer package) asks this one to stop, so the newer one serves
		if self.path.startswith("/__rfc/quit"):
			if self.headers.get("Origin"):
				self.send_error(403)
				return
			self.small(204, b"", "text/plain")
			threading.Thread(target=self.server.shutdown, daemon=True).start()
			return
		if self.path.startswith(("/__rfc/alive", "/__rfc/bye")):
			n = min(int(self.headers.get("Content-Length") or 0), 64)
			pid = self.rfile.read(n).decode("ascii", "replace").strip() if n > 0 else ""
			(page_bye if self.path.startswith("/__rfc/bye") else page_alive)(pid)
			return self.small(204, b"", "text/plain")
		if self.path.startswith("/__rfc/log"):
			# The tools' own log (the steps they took and their errors, never codeplug data), kept on this computer in
			# ~/.rfclassic/tools.log for troubleshooting: the browser's console is out of reach once the page closes
			# (v0.4.6). Only this site's pages
			origin = self.headers.get("Origin", "")
			host = self.headers.get("Host", "")
			if origin and origin not in (f"http://{host}", f"http://localhost:{self.server.server_port}", f"http://127.0.0.1:{self.server.server_port}"):
				self.send_error(403)
				return
			n = min(int(self.headers.get("Content-Length") or 0), 256 * 1024)
			text = self.rfile.read(n).decode("utf-8", "replace") if n > 0 else ""
			tools_log(text)
			return self.small(204, b"", "text/plain")
		if not self.path.startswith(("/rr/", "/__rfc/admin", "/__rfc/prefs")):
			self.send_error(404)
			return
		# Only this site's pages: another web site open in the browser can't use the key through here
		origin = self.headers.get("Origin", "")
		host = self.headers.get("Host", "")
		if origin and origin not in (f"http://{host}", f"http://localhost:{self.server.server_port}", f"http://127.0.0.1:{self.server.server_port}"):
			self.send_error(403)
			return
		try:
			n = int(self.headers.get("Content-Length", "0"))
			req = json.loads(self.rfile.read(min(n, 1 << 20)) or b"{}")
			if self.path.startswith("/__rfc/admin"):
				res, code = admin_check(req), 200
			elif self.path.startswith("/__rfc/prefs"):
				res, code = prefs_write(req), 200
			else:
				res, code = {"ok": True, **rr_call(req)}, 200
		except RRError as e:
			res, code = {"ok": False, "error": str(e)}, 200
		except (ValueError, KeyError, TypeError) as e:
			res, code = {"ok": False, "error": f"Bad request: {e}"}, 400
		body = json.dumps(res).encode("utf-8")
		self.send_response(code)
		self.send_header("Content-Type", "application/json")
		self.send_header("Content-Length", str(len(body)))
		self.end_headers()
		self.wfile.write(body)


# The Codeplug Editor's remembered choices (site/static/js/editor/prefs.js): a small JSON file beside the saved login,
# so they last across browsers, ports and new versions of the package
TOOLS_LOG = os.path.join(os.path.expanduser("~"), ".rfclassic", "tools.log")
_tools_log_lock = threading.Lock()


def tools_log(text):
	"""Lines the pages send (/__rfc/log): appended, the file cut to its last half past 2 MB"""
	if not text:
		return
	try:
		with _tools_log_lock:
			os.makedirs(os.path.dirname(TOOLS_LOG), exist_ok=True)
			if os.path.exists(TOOLS_LOG) and os.path.getsize(TOOLS_LOG) > 2_000_000:
				with open(TOOLS_LOG, "rb") as f:
					f.seek(-1_000_000, 2)
					keep = f.read()
				with open(TOOLS_LOG, "wb") as f:
					f.write(keep)
			with open(TOOLS_LOG, "a", encoding="utf-8") as f:
				f.write(text if text.endswith("\n") else text + "\n")
	except OSError:
		pass


PREFS_FILE = os.path.join(os.path.expanduser("~"), ".rfclassic", "prefs.json")
_prefs_lock = threading.Lock()


def prefs_read():
	try:
		with open(PREFS_FILE, encoding="utf-8") as f:
			v = json.load(f)
		return v if isinstance(v, dict) else {}
	except (OSError, ValueError):
		return {}


def prefs_write(req):
	if not isinstance(req, dict):
		return {"ok": False}
	with _prefs_lock:
		p = prefs_read()
		for k, v in list(req.items())[:50]:
			if isinstance(k, str) and len(k) <= 40 and isinstance(v, (str, int, float, bool)) and len(str(v)) <= 200:
				p[k] = v
		os.makedirs(os.path.dirname(PREFS_FILE), exist_ok=True)
		tmp = PREFS_FILE + ".tmp"
		with open(tmp, "w", encoding="utf-8") as f:
			json.dump(p, f)
		os.replace(tmp, PREFS_FILE)
	return {"ok": True}


# The Codeplug Editor's administrator code and its lock (site/static/js/editor/guard.js), kept in a file on this
# computer, so clearing the browser or using another one doesn't give fresh tries. Only the codes' SHA-256 are here.
# Three wrong administrator codes lock it until the master reset code; three wrong master codes lock that out for a
# time that grows with each lock-out, up to 23 h 59 min
ADMIN_FILE = os.path.join(os.path.expanduser("~"), ".rfclassic", "admin-lock.json")
ADMIN_SHA256 = "7a7f04c0aa384e6ed4890273c07683c942e373f23e78e39e9418f9792e9a798d"
MASTER_SHA256 = "5cfaae462bf88066c36bed21fb07bbee16acf6b110840f57c7b2a760dbc80919"
ADMIN_TRIES = 3
MASTER_WAITS_S = [15 * 60, 60 * 60, 3 * 3600, 6 * 3600, 12 * 3600, 23 * 3600 + 59 * 60]
_admin_lock = threading.Lock()


def _admin_state():
	try:
		with open(ADMIN_FILE, encoding="utf-8") as f:
			v = json.load(f)
		return {"wrong": int(v.get("wrong", 0)), "locked": bool(v.get("locked")), "mwrong": int(v.get("mwrong", 0)),
			"lockouts": int(v.get("lockouts", 0)), "until": float(v.get("until", 0))}
	except (OSError, ValueError, TypeError):
		return {"wrong": 0, "locked": False, "mwrong": 0, "lockouts": 0, "until": 0.0}


def _admin_keep(st):
	os.makedirs(os.path.dirname(ADMIN_FILE), exist_ok=True)
	tmp = ADMIN_FILE + ".tmp"
	with open(tmp, "w", encoding="utf-8") as f:
		json.dump(st, f)
	os.replace(tmp, ADMIN_FILE)
	try:
		os.chmod(ADMIN_FILE, 0o600)
	except OSError:
		pass


def admin_check(req):
	"""kind "status" | "admin" | "master", code: {ok, locked, wait_s}"""
	import hashlib
	kind = str(req.get("kind", "status"))
	digest = hashlib.sha256(str(req.get("code", "")).strip().encode("utf-8")).hexdigest()
	with _admin_lock:
		st = _admin_state()
		now = time.time()
		wait = max(0, int(st["until"] - now + 0.999))
		if kind == "lock" and not st["locked"]:
			# the browser knew of a lock this file didn't (the file was removed): it holds here too
			st["locked"] = True
			_admin_keep(st)
		elif kind == "admin" and not st["locked"]:
			if digest == ADMIN_SHA256:
				st["wrong"] = 0
				_admin_keep(st)
				return {"ok": True, "locked": False, "wait_s": 0}
			st["wrong"] += 1
			st["locked"] = st["wrong"] >= ADMIN_TRIES
			_admin_keep(st)
		elif kind == "master" and st["locked"] and not wait:
			if digest == MASTER_SHA256:
				st = {"wrong": 0, "locked": False, "mwrong": 0, "lockouts": 0, "until": 0.0}
				_admin_keep(st)
				return {"ok": True, "locked": False, "wait_s": 0}
			st["mwrong"] += 1
			if st["mwrong"] >= ADMIN_TRIES:
				st["mwrong"] = 0
				st["until"] = now + MASTER_WAITS_S[min(st["lockouts"], len(MASTER_WAITS_S) - 1)]
				st["lockouts"] += 1
				wait = int(st["until"] - now + 0.999)
			_admin_keep(st)
		return {"ok": False, "locked": st["locked"], "wait_s": wait}


# What /__rfc/ping answers: this program, its version and its folder, so a second start finds its own copy only
PING_ID = "jarff %s %08x" % (VERSION.replace(" ", "-"), zlib.crc32(os.path.abspath(HERE).encode("utf-8")))


def port_open(port, wait=0.3):
	"""Whether something listens on this computer's port (a plain socket: no proxy, a short wait)"""
	try:
		with socket.create_connection(("127.0.0.1", port), timeout=wait):
			return True
	except OSError:
		return False


def local_ping(port):
	"""What a copy of this program on the port says it is, or None"""
	if not port_open(port):
		return None
	try:
		c = http.client.HTTPConnection("127.0.0.1", port, timeout=1.5)
		c.request("GET", "/__rfc/ping")
		r = c.getresponse()
		who = r.read(200).decode("utf-8", "replace") if r.status == 200 else ""
		c.close()
		return who
	except (OSError, http.client.HTTPException):
		return ""


def local_post(port, path):
	try:
		c = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
		c.request("POST", path, body=b"")	# no Origin: the quit request is refused to web pages
		c.getresponse().read()
		c.close()
	except (OSError, http.client.HTTPException):
		pass


class SiteFiles:
	"""The site's files: from site.zip (one file in the package, quick to unzip and copy) or a site folder."""

	def __init__(self, path):
		self.zip = None
		if os.path.isfile(path):
			self.zip = zipfile.ZipFile(path)
			names = self.zip.namelist()
			self.files = set(names)
			self.dirs = {""}
			for n in names:
				parts = n.split("/")[:-1]
				for i in range(1, len(parts) + 1):
					self.dirs.add("/".join(parts[:i]))
			self.lock = threading.Lock()
		else:
			self.root = os.path.abspath(path)

	def _disk(self, rel):
		full = os.path.abspath(os.path.join(self.root, *rel.split("/")))
		return full if full == self.root or full.startswith(self.root + os.sep) else None

	def isdir(self, rel):
		if self.zip:
			return rel.rstrip("/") in self.dirs
		full = self._disk(rel)
		return bool(full) and os.path.isdir(full)

	def read(self, rel):
		if ".." in rel.split("/"):
			return None
		if self.zip:
			if rel not in self.files:
				return None
			with self.lock:
				return self.zip.read(rel)
		full = self._disk(rel)
		if not full or not os.path.isfile(full):
			return None
		with open(full, "rb") as f:
			return f.read()


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
	daemon_threads = True
	allow_reuse_address = True


def main():
	ap = argparse.ArgumentParser(description="JARFF: installer and Codeplug Editor on this computer")
	ap.add_argument("--port", type=int, default=8000)
	ap.add_argument("--site", default=None, help="site.zip or a site folder (default: site.zip, else site, beside this file)")
	ap.add_argument("--no-browser", action="store_true")
	ap.add_argument("--quit-when-idle", action="store_true", help=argparse.SUPPRESS)	# the default since v2.6
	ap.add_argument("--stay", action="store_true", help="keep running after the last page is closed")
	a = ap.parse_args()
	if a.site is None:
		a.site = os.path.join(HERE, "site.zip")
		if not os.path.isfile(a.site):
			a.site = os.path.join(HERE, "site")
	site = SiteFiles(a.site)
	if site.read("index.html") is None:
		sys.exit(f"No site in {a.site}")
	# Already running: this same package (version and folder) opens the editor in it instead of starting another. An
	# older or other copy (one whose page was left open keeps running) is asked to stop, so it can't serve its old
	# pages in place of these; one too old to be asked keeps its port and this one takes the next free port.
	# The ports are all tried at once with a short wait and no proxy: one at a time, Windows takes about a second to
	# turn down each unused port, and urllib asks Windows' proxy settings first, which made the start take up to a minute
	ports = list(range(a.port, a.port + 20))
	with concurrent.futures.ThreadPoolExecutor(max_workers=len(ports)) as ex:
		answers = dict(zip(ports, ex.map(local_ping, ports)))
	for port in ports:
		who = answers[port]
		if not who:
			continue
		if who == PING_ID:
			if not a.no_browser:
				webbrowser.open(f"http://localhost:{port}/codeplug/")
			return
		if who.startswith(("rfclassic", "jarff")):
			print(f"Another copy ({who.split(' ')[1] if ' ' in who else 'older'}) was running on port {port}: asking it to stop")
			local_post(port, "/__rfc/quit")
			for _ in range(20):	# until its port is free, at most 2 s
				if not port_open(port):
					break
				time.sleep(0.1)
			print("  If a page of an older version is still open in your browser, close it: it keeps that version running.")
	for port in range(a.port, a.port + 20):
		try:
			srv = Server(("127.0.0.1", port), Handler)
			srv.site = site
			break
		except OSError:
			continue
	else:
		sys.exit("No free port")
	url = f"http://localhost:{port}/"
	print(f"JARFF {VERSION} is running at {url}")
	print(f"  Installer:       {url}flash/")
	print(f"  Codeplug Editor: {url}codeplug/")
	print(f"  RadioReference:  {'ready' if app_key() else 'no application key (radioreference.key)'}")
	print("Use Chrome or Edge.")
	print("This window closes by itself a few seconds after you close the last page of the editor or installer" if not a.stay
	      else "Close this window to stop.")
	if not a.no_browser:
		threading.Thread(target=lambda: webbrowser.open(url + "codeplug/"), daemon=True).start()
	if not a.stay:
		threading.Thread(target=idle_watch, args=(srv,), daemon=True).start()
	try:
		srv.serve_forever()
	except KeyboardInterrupt:
		pass


# Run with no window (pythonw on Windows: the .pyw and the Windows starter): there is no console to print to, so
# what it says goes to a log in ~/.rfclassic, and an error that stops it shows in a message box
LOG_FILE = os.path.join(os.path.expanduser("~"), ".rfclassic", "launcher.log")


def windowless():
	return sys.stdout is None or sys.stderr is None or "pythonw" in os.path.basename(sys.executable).lower()


def to_log():
	try:
		os.makedirs(os.path.dirname(LOG_FILE), exist_ok=True)
		big = os.path.isfile(LOG_FILE) and os.path.getsize(LOG_FILE) > 256 << 10
		f = open(LOG_FILE, "w" if big else "a", encoding="utf-8", buffering=1)	# a second start keeps the first's
		f.write(time.strftime("\n--- %Y-%m-%d %H:%M:%S\n"))
	except OSError:
		f = open(os.devnull, "w")
	sys.stdout = sys.stderr = f


def error_box(text):
	title = "JARFF"
	try:
		if os.name == "nt":
			import ctypes
			ctypes.windll.user32.MessageBoxW(None, text, title, 0x10)	# MB_ICONERROR
		elif sys.platform == "darwin":
			import subprocess
			subprocess.run(["osascript", "-e", f'display alert "{title}" message {json.dumps(text)}'], check=False)
	except Exception:
		pass


if __name__ == "__main__":
	if windowless():
		to_log()
		try:
			main()
		except SystemExit as e:
			if e.code not in (None, 0):
				error_box(str(e.code) + "\n\nThe log: " + LOG_FILE)
			raise
		except Exception as e:
			import traceback
			traceback.print_exc()
			error_box(f"It stopped: {e}\n\nThe log: {LOG_FILE}")
			raise SystemExit(1)
	else:
		main()
