// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// The RadioReference SOAP web service, for the editor's requests at /rr/: the port of tools/jarff.py's
package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var rrURL = "https://api.radioreference.com/soap2/"

// Set by build.sh from the owner's key file, scrambled ("x1:..."); never in the source
var packagedKey = ""

const rrVersion = "18"

// An answer for the user ("ok": false)
type rrError string

func (e rrError) Error() string { return string(e) }

type badRequest string

func (e badRequest) Error() string { return string(e) }

// Scrambling only stops casual reading: the program has to be able to undo it
func keyPlain(line string) string {
	if !strings.HasPrefix(line, "x1:") {
		return line
	}
	b, err := base64.StdEncoding.DecodeString(line[3:])
	if err != nil {
		return ""
	}
	pad := sha256.Sum256([]byte("n5sdd-fork rr key"))
	for i := range b {
		b[i] ^= pad[i%32]
	}
	return string(b)
}

// RR_APP_KEY, else the user's own key file, else the packaged key
func appKey() string {
	if k := strings.TrimSpace(os.Getenv("RR_APP_KEY")); k != "" {
		return k
	}
	if b, err := os.ReadFile(filepath.Join(home(), "radioreference.key")); err == nil {
		for _, line := range strings.Split(string(b), "\n") {
			if line = strings.TrimSpace(line); line != "" && !strings.HasPrefix(line, "#") {
				return keyPlain(line)
			}
		}
	}
	return keyPlain(packagedKey)
}

// --- XML to plain values ---

type node struct {
	name string
	text string
	kids []*node
}

func parseXML(data []byte) (*node, error) {
	d := xml.NewDecoder(bytes.NewReader(data))
	d.CharsetReader = func(charset string, r io.Reader) (io.Reader, error) {
		switch strings.ToLower(charset) {
		case "iso-8859-1", "windows-1252", "us-ascii":
			b, err := io.ReadAll(r)
			if err != nil {
				return nil, err
			}
			out := make([]rune, len(b))
			for i, c := range b {
				out[i] = rune(c)
			}
			return strings.NewReader(string(out)), nil
		}
		return nil, errors.New("unknown encoding " + charset)
	}
	root := &node{}
	stack := []*node{root}
	for {
		t, err := d.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
		top := stack[len(stack)-1]
		switch v := t.(type) {
		case xml.StartElement:
			n := &node{name: v.Name.Local}
			top.kids = append(top.kids, n)
			stack = append(stack, n)
		case xml.EndElement:
			stack = stack[:len(stack)-1]
		case xml.CharData:
			if len(top.kids) == 0 {
				top.text += string(v)
			}
		}
	}
	return root, nil
}

func (n *node) find(name string) *node {
	if n.name == name {
		return n
	}
	for _, k := range n.kids {
		if f := k.find(name); f != nil {
			return f
		}
	}
	return nil
}

type obj = map[string]any

func (n *node) value() any {
	if len(n.kids) == 0 {
		return strings.TrimSpace(n.text)
	}
	list := true
	for _, k := range n.kids {
		list = list && k.name == "item"
	}
	if list {
		out := []any{}
		for _, k := range n.kids {
			out = append(out, k.value())
		}
		return out
	}
	out := obj{}
	for _, k := range n.kids {
		out[k.name] = k.value()
	}
	return out
}

func asList(x any) []any {
	switch v := x.(type) {
	case nil:
		return nil
	case string:
		if v == "" {
			return nil
		}
	case []any:
		return v
	}
	return []any{x}
}

// The list's entries that are records
func records(x any) []obj {
	var out []obj
	for _, v := range asList(x) {
		if o, ok := v.(obj); ok {
			out = append(out, o)
		}
	}
	return out
}

// o[key] as text, or def when absent
func str(o obj, key string, def ...string) string {
	v, ok := o[key]
	if !ok {
		if len(def) > 0 {
			return def[0]
		}
		return ""
	}
	return text(v)
}

func text(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		return x
	case float64:
		return strconv.FormatFloat(x, 'f', -1, 64)
	case int:
		return strconv.Itoa(x)
	case bool:
		return strconv.FormatBool(x)
	}
	b, _ := json.Marshal(v)
	return string(b)
}

// A number from the request or the service
func number(v any) (int, error) {
	if f, ok := v.(float64); ok {
		return int(f), nil
	}
	n, err := strconv.Atoi(strings.TrimSpace(text(v)))
	if err != nil {
		return 0, badRequest(fmt.Sprintf("not a number: %q", text(v)))
	}
	return n, nil
}

// --- SOAP ---

type param struct {
	name  string
	value any // nil: an empty element, the service's "all"
}

type login struct{ user, pw string }

func escape(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(s)
}

func soap(op string, params []param, l login) (any, error) {
	n, err := soapNode(op, params, l)
	if err != nil || n == nil {
		return nil, err
	}
	return n.value(), nil
}

// The result element itself, its parts in the order sent
func soapNode(op string, params []param, l login) (*node, error) {
	key := appKey()
	if key == "" {
		return nil, rrError("No RadioReference application key (radioreference.key or RR_APP_KEY)")
	}
	var parts strings.Builder
	for _, p := range params {
		if p.value == nil {
			fmt.Fprintf(&parts, "<%s/>", p.name)
		} else {
			fmt.Fprintf(&parts, "<%s>%s</%s>", p.name, escape(text(p.value)), p.name)
		}
	}
	auth := "<authInfo><appKey>" + escape(key) + "</appKey><username>" + escape(l.user) + "</username><password>" + escape(l.pw) +
		"</password><version>" + rrVersion + "</version><style>doc</style></authInfo>"
	body := `<?xml version="1.0" encoding="UTF-8"?><Envelope><Header/><Body><` + op + ">" + parts.String() + auth + "</" + op + "></Body></Envelope>"
	req, err := http.NewRequest("POST", rrURL, strings.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "text/xml;charset=UTF-8")
	req.Header.Set("User-Agent", userAgent)
	data, _, err := do(req, time.Minute, 64<<20)
	if err != nil {
		var se statusError
		if !errors.As(err, &se) {
			return nil, rrError("Couldn't reach RadioReference: " + err.Error())
		}
		if len(se.body) == 0 {
			return nil, rrError(fmt.Sprintf("RadioReference answered HTTP %d", se.code))
		}
		data = se.body
	}
	root, err := parseXML(data)
	if err != nil {
		return nil, rrError("Unexpected answer from RadioReference")
	}
	if f := root.find("Fault"); f != nil {
		if s := f.find("faultstring"); s != nil && s.text != "" {
			return nil, rrError(s.text)
		}
		return nil, rrError("RadioReference refused the request")
	}
	if r := root.find(op + "Response"); r != nil {
		if len(r.kids) == 0 {
			return nil, nil
		}
		return r.kids[0], nil
	}
	return nil, rrError("Unexpected answer from RadioReference")
}

// --- The saved login: in the user's own folder, not the package's ---

func loginLoad() login {
	v := readJSON("rr-login.json")
	return login{str(v, "username"), str(v, "password")}
}

func loginSave(l login) {
	b, _ := json.Marshal(obj{"username": l.user, "password": l.pw})
	writeFile("rr-login.json", b)
}

// --- Lookups ---

var (
	cacheMu sync.Mutex
	cache   = map[string]any{}
)

func cached(name string, fn func() (any, error)) (any, error) {
	cacheMu.Lock()
	v, ok := cache[name]
	cacheMu.Unlock()
	if ok {
		return v, nil
	}
	v, err := fn()
	if err != nil {
		return nil, err
	}
	cacheMu.Lock()
	cache[name] = v
	cacheMu.Unlock()
	return v, nil
}

// A code list (modes, tags, system types): code -> description
func codes(name, op, idKey, descKey string, l login) (map[string]string, error) {
	v, err := cached(name, func() (any, error) {
		r, err := soap(op, []param{{map[bool]string{true: "mode", false: "id"}[op == "getMode"], nil}}, l)
		if err != nil {
			return nil, err
		}
		m := map[string]string{}
		for _, o := range records(r) {
			m[str(o, idKey, "None")] = str(o, descKey)
		}
		return m, nil
	})
	if err != nil {
		return nil, err
	}
	return v.(map[string]string), nil
}

func modes(l login) (map[string]string, error) {
	return codes("modes", "getMode", "mode", "modeName", l)
}
func tags(l login) (map[string]string, error) { return codes("tags", "getTag", "tagId", "tagDescr", l) }

func tagNames(o obj, tg map[string]string) string {
	var names []string
	for _, t := range asList(o["tags"]) {
		id, name := text(t), ""
		if m, ok := t.(obj); ok {
			id, name = str(m, "tagId", "None"), str(m, "tagDescr")
		}
		if name == "" {
			name = tg[id]
		}
		if name != "" {
			names = append(names, name)
		}
	}
	return strings.Join(names, ", ")
}

func county(ctid any, l login) (obj, error) {
	id, err := number(ctid)
	if err != nil {
		return nil, err
	}
	r, err := soap("getCountyInfo", []param{{"ctid", id}}, l)
	if err != nil {
		return nil, err
	}
	c, ok := r.(obj)
	if !ok {
		return nil, rrError("County not found")
	}
	cats := []any{}
	for _, cat := range records(c["cats"]) {
		subs := []any{}
		for _, s := range records(cat["subcats"]) {
			if str(s, "scid") == "" {
				continue
			}
			scid, err := number(s["scid"])
			if err != nil {
				return nil, err
			}
			subs = append(subs, obj{"scid": scid, "name": str(s, "scName")})
		}
		if len(subs) > 0 {
			cid, _ := number(cat["cid"])
			cats = append(cats, obj{"cid": cid, "name": str(cat, "cName"), "subcats": subs})
		}
	}
	trs := []any{}
	for _, t := range records(c["trsList"]) {
		if str(t, "sid") == "" {
			continue
		}
		sid, err := number(t["sid"])
		if err != nil {
			return nil, err
		}
		trs = append(trs, obj{"sid": sid, "name": str(t, "sName"), "type": str(t, "sType")})
	}
	if n, err := number(c["ctid"]); err == nil && n != 0 {
		id = n
	}
	return obj{"ctid": id, "name": str(c, "countyName"), "cats": cats, "trs": trs}, nil
}

func countyKey(name string) string {
	n := strings.Join(strings.Fields(strings.ReplaceAll(strings.ToLower(name), ".", "")), " ")
	for _, w := range []string{" county", " parish", " borough", " census area", " municipality", " city and borough"} {
		n = strings.TrimSuffix(n, w)
	}
	return strings.TrimSpace(strings.TrimPrefix(n, "city of "))
}

type countyRef struct {
	Ctid int    `json:"ctid"`
	Name string `json:"name"`
}

// A state's counties (RadioReference's state IDs are the US FIPS state codes), by name
func stateCounties(stid any, l login) ([]countyRef, error) {
	id, err := number(stid)
	if err != nil {
		return nil, err
	}
	v, err := cached(fmt.Sprintf("state%d", id), func() (any, error) {
		st, err := soap("getStateInfo", []param{{"stid", id}}, l)
		if err != nil {
			return nil, err
		}
		var all []countyRef
		var walk func(any)
		walk = func(x any) {
			switch m := x.(type) {
			case obj:
				name := str(m, "countyName")
				if name == "" {
					name = str(m, "name")
				}
				if n, err := number(m["ctid"]); err == nil && n != 0 && name != "" {
					all = append(all, countyRef{n, name})
				}
				keys := make([]string, 0, len(m))
				for k := range m {
					keys = append(keys, k)
				}
				sort.Strings(keys)
				for _, k := range keys {
					walk(m[k])
				}
			case []any:
				for _, v := range m {
					walk(v)
				}
			}
		}
		walk(st)
		sort.SliceStable(all, func(i, j int) bool { return strings.ToLower(all[i].Name) < strings.ToLower(all[j].Name) })
		seen := map[int]bool{}
		res := []countyRef{}
		for _, c := range all {
			if !seen[c.Ctid] {
				seen[c.Ctid] = true
				res = append(res, c)
			}
		}
		if len(res) == 0 {
			return nil, rrError("No counties found for that state")
		}
		return res, nil
	})
	if err != nil {
		return nil, err
	}
	return v.([]countyRef), nil
}

// The county a US city is in, from OpenStreetMap's geocoder (Nominatim): its name, or ""
func cityCounty(city, state string) string {
	q := url.Values{"city": {city}, "state": {state}, "country": {"us"}, "format": {"jsonv2"}, "addressdetails": {"1"}, "limit": {"3"}}
	data, _, err := fetch(cityURL+"?"+q.Encode(), map[string]string{"User-Agent": userAgent + " (radio programming software; city to county lookup)"},
		20*time.Second, 1<<20)
	var hits []obj
	if err != nil || json.Unmarshal(data, &hits) != nil {
		return ""
	}
	for _, h := range hits {
		a, _ := h["address"].(obj)
		c := str(a, "county")
		if c == "" && str(a, "city") != "" {
			c = str(a, "city") + " city" // an independent city has no county
		}
		if c != "" {
			return c
		}
	}
	return ""
}

func csvRow(out *strings.Builder, all bool, fields ...string) {
	for i, f := range fields {
		if i > 0 {
			out.WriteByte(',')
		}
		if all || strings.ContainsAny(f, ",\"\r\n") {
			out.WriteString(`"` + strings.ReplaceAll(f, `"`, `""`) + `"`)
		} else {
			out.WriteString(f)
		}
	}
	out.WriteByte('\n')
}

// Frequencies of subcategories as RadioReference's frequency CSV (the editor's import reads it)
func freqsCSV(scids []any, names obj, l login) (string, int, error) {
	md, err := modes(l)
	if err != nil {
		return "", 0, err
	}
	tg, err := tags(l)
	if err != nil {
		return "", 0, err
	}
	var out strings.Builder
	csvRow(&out, true, "Frequency Output", "Frequency Input", "FCC Callsign", "Agency/Category", "Description", "Alpha Tag",
		"PL Tone", "Mode", "Class Station Use", "Tag")
	skipped := 0
	for _, scid := range scids {
		id, err := number(scid)
		if err != nil {
			return "", 0, err
		}
		r, err := soap("getSubcatFreqs", []param{{"scid", id}}, l)
		if err != nil {
			return "", 0, err
		}
		for _, f := range records(r) {
			if str(f, "enc", "0") == "2" {
				skipped++ // fully encrypted: nothing to hear
				continue
			}
			mode, ok := md[str(f, "mode")]
			if !ok {
				mode = str(f, "mode")
			}
			tone := str(f, "tone")
			if cc := str(f, "colorCode"); tone == "" && cc != "" && cc != "0" && strings.Contains(strings.ToUpper(mode), "DMR") {
				tone = "CC" + cc
			}
			csvRow(&out, true, str(f, "out"), str(f, "in"), str(f, "callsign"), str(names, text(scid)), str(f, "descr"),
				str(f, "alpha"), tone, mode, str(f, "class"), tagNames(f, tg))
		}
	}
	return out.String(), skipped, nil
}

type talkgroup struct {
	id                               int
	mode, name, desc, tags, cat, enc string
}

func talkgroups(sid int, l login) ([]talkgroup, error) {
	tg, err := tags(l)
	if err != nil {
		return nil, err
	}
	r, err := soap("getTrsTalkgroupCats", []param{{"sid", sid}}, l)
	if err != nil {
		return nil, err
	}
	cats := map[string]string{}
	for _, c := range records(r) {
		cats[str(c, "tgCid", "None")] = str(c, "tgCname")
	}
	r, err = soap("getTrsTalkgroups", []param{{"sid", sid}, {"tgCid", 0}, {"tgTag", 0}, {"tgDec", 0}}, l)
	if err != nil {
		return nil, err
	}
	var out []talkgroup
	for _, t := range records(r) {
		dec := str(t, "tgDec")
		id, err := strconv.Atoi(dec)
		if err != nil || strings.Trim(dec, "0123456789") != "" {
			continue
		}
		out = append(out, talkgroup{id: id, mode: str(t, "tgMode"), name: str(t, "tgAlpha"), desc: str(t, "tgDescr"),
			tags: tagNames(t, tg), cat: cats[str(t, "tgCid")], enc: str(t, "enc", "0")})
	}
	return out, nil
}

// A trunked system's talkgroups as RadioReference's talkgroup CSV
func talkgroupsCSV(sid any, l login) (string, error) {
	id, err := number(sid)
	if err != nil {
		return "", err
	}
	tgs, err := talkgroups(id, l)
	if err != nil {
		return "", err
	}
	var out strings.Builder
	csvRow(&out, false, "Decimal", "Hex", "Alpha Tag", "Mode", "Description", "Tag", "Category")
	for _, t := range tgs {
		mode := t.mode
		if mode == "" {
			mode = "D"
		}
		if t.enc == "2" && !strings.Contains(mode, "E") {
			mode += "E"
		}
		csvRow(&out, false, strconv.Itoa(t.id), strconv.FormatInt(int64(t.id), 16), t.name, mode, t.desc, t.tags, t.cat)
	}
	return out.String(), nil
}

// A trunked system: its type, IDs, sites with their frequencies, and talkgroups, for the editor's system builder
func trunked(sid any, l login) (obj, error) {
	id, err := number(sid)
	if err != nil {
		return nil, err
	}
	r, err := soap("getTrsDetails", []param{{"sid", id}}, l)
	if err != nil {
		return nil, err
	}
	d, ok := r.(obj)
	if !ok {
		return nil, rrError("System not found")
	}
	ids := []any{}
	for _, x := range records(d["sysid"]) {
		ids = append(ids, obj{"sysid": str(x, "sysid"), "wacn": str(x, "wacn")})
	}
	r, err = soap("getTrsSites", []param{{"sid", id}}, l)
	if err != nil {
		return nil, err
	}
	sites := []any{}
	for _, st := range records(r) {
		freqs := []any{}
		for _, f := range records(st["siteFreqs"]) {
			if mhz, err := strconv.ParseFloat(str(f, "freq"), 64); err == nil {
				freqs = append(freqs, obj{"hz": int64(math.RoundToEven(mhz * 1e6)), "use": strings.ToLower(str(f, "use"))})
			}
		}
		num := func(key string, base int) any {
			n, err := strconv.ParseInt(str(st, key), base, 64)
			if err != nil {
				return nil
			}
			return n
		}
		sites = append(sites, obj{"rfss": num("rfss", 10), "site": num("siteNumber", 10), "nac": num("nac", 16),
			"name": str(st, "siteDescr"), "county": str(st, "siteCtid"), "freqs": freqs})
	}
	tgs, err := talkgroups(id, l)
	if err != nil {
		return nil, err
	}
	list := []any{}
	for _, t := range tgs {
		list = append(list, obj{"id": t.id, "name": t.name, "desc": t.desc, "cat": t.cat, "tag": t.tags,
			"enc": t.enc != "0" || strings.Contains(t.mode, "E")})
	}
	ty, err := codes("types", "getTrsType", "sType", "sTypeDescr", l)
	if err != nil {
		return nil, err
	}
	fl, err := codes("flavors", "getTrsFlavor", "sFlavor", "sFlavorDescr", l)
	if err != nil {
		return nil, err
	}
	return obj{"sid": id, "name": str(d, "sName"), "type": ty[str(d, "sType")], "flavor": fl[str(d, "sFlavor")], "ids": ids,
		"sites": sites, "talkgroups": list}, nil
}

// All of an element's text, in one line
func flat(n *node) string {
	if n == nil {
		return ""
	}
	if len(n.kids) == 0 {
		return strings.TrimSpace(n.text)
	}
	var p []string
	for _, k := range n.kids {
		p = append(p, flat(k))
	}
	return strings.Join(p, " ")
}

func (n *node) child(name string) *node {
	if n != nil {
		for _, k := range n.kids {
			if k.name == name {
				return k
			}
		}
	}
	return nil
}

func cut(s string, n int) string {
	r := []rune(s)
	return string(r[:min(len(r), n)])
}

// A call sign's FCC license from RadioReference's copy of the FCC database: the GMRS check when the FCC's own servers
// turn this computer away
func fccRecord(call string, l login) (obj, error) {
	cs := callSign(call)
	if cs == "" {
		return nil, rrError("No call sign")
	}
	d, err := soapNode("fccGetCallsign", []param{{"callsign", cs}}, l)
	if err != nil {
		return nil, err
	}
	if d == nil || len(d.kids) == 0 {
		return obj{"found": false}, nil
	}
	out := obj{"found": strings.TrimSpace(flat(d.child("callsign"))) != ""}
	for _, k := range []string{"licensee", "callsign", "status", "grantDate", "radioService", "notes"} {
		out[k] = strings.TrimSpace(flat(d.child(k)))
	}
	out["frequencies"] = cut(flat(d.child("frequencies")), 4000)
	if code := out["radioService"].(string); code != "" && len(code) <= 8 {
		sd, err := soapNode("fccGetRadioServiceCode", []param{{"code", code}}, l)
		var re rrError
		if err != nil && !errors.As(err, &re) {
			return nil, err
		}
		if c := sd.child("description"); c != nil {
			sd = c
		}
		if desc := strings.TrimSpace(flat(sd)); err == nil && desc != "" {
			out["radioService"] = code + " - " + desc
		}
	}
	out["locations"] = cut(flat(d.child("locations")), 2000)
	out["all"] = cut(flat(d), 6000)
	fields := []string{}
	for _, k := range d.kids {
		fields = append(fields, k.name)
	}
	sort.Strings(fields)
	out["fields"] = fields[:min(len(fields), 40)]
	return out, nil
}

func rrCall(req obj) (obj, error) {
	res, err := rrCall1(req)
	// Kept for next time when the user asked and the service took the login
	op := str(req, "op")
	if err == nil && req["remember"] == true && op != "status" && op != "forget" && str(req, "password") != "" {
		loginSave(login{str(req, "username"), str(req, "password")})
	}
	return res, err
}

func rrCall1(req obj) (obj, error) {
	op := str(req, "op")
	switch op {
	case "status":
		return obj{"key": appKey() != "", "saved": loginLoad().user}, nil
	case "forget":
		os.Remove(filepath.Join(home(), "rr-login.json"))
		return obj{}, nil
	}
	l := login{str(req, "username"), str(req, "password")}
	if l.pw == "" {
		if s := loginLoad(); s.user != "" && (l.user == "" || l.user == s.user) {
			l = s
		}
	}
	if l.user == "" || l.pw == "" {
		return nil, rrError("Enter your RadioReference user name and password")
	}
	switch op {
	case "check":
		u, err := soap("getUserData", nil, l)
		if err != nil {
			return nil, err
		}
		m, ok := u.(obj)
		if !ok {
			m = obj{}
		}
		return obj{"user": m}, nil
	case "zip":
		zip, err := number(req["zip"])
		if err != nil {
			return nil, err
		}
		z, err := soap("getZipcodeInfo", []param{{"zipcode", zip}}, l)
		if err != nil {
			return nil, err
		}
		m, ok := z.(obj)
		if !ok || str(m, "ctid") == "" {
			return nil, rrError("ZIP code not found")
		}
		return county(m["ctid"], l)
	case "county":
		return county(req["ctid"], l)
	case "state":
		c, err := stateCounties(req["stid"], l)
		if err != nil {
			return nil, err
		}
		return obj{"counties": c}, nil
	case "city":
		counties, err := stateCounties(req["stid"], l)
		if err != nil {
			return nil, err
		}
		name := cityCounty(cut(str(req, "city"), 80), cut(str(req, "state"), 40))
		if key := countyKey(name); key != "" {
			for _, want := range []string{key, strings.TrimSuffix(key, " city")} {
				for _, c := range counties {
					if countyKey(c.Name) == want {
						res, err := county(float64(c.Ctid), l)
						if err != nil {
							return nil, err
						}
						res["via"] = name
						return res, nil
					}
				}
			}
		}
		return obj{"counties": counties, "guess": name}, nil
	case "freqs":
		scids, ok := req["scids"].([]any)
		if !ok {
			return nil, badRequest("scids")
		}
		names, _ := req["names"].(obj)
		csv, skipped, err := freqsCSV(scids, names, l)
		if err != nil {
			return nil, err
		}
		return obj{"csv": csv, "encrypted": skipped}, nil
	case "talkgroups":
		csv, err := talkgroupsCSV(req["sid"], l)
		if err != nil {
			return nil, err
		}
		return obj{"csv": csv}, nil
	case "trs":
		return trunked(req["sid"], l)
	case "fcc":
		return fccRecord(str(req, "callsign"), l)
	}
	return nil, rrError("Unknown request")
}
