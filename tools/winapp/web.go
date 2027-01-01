// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// The lists the editor and installer read from other sites (those send no CORS headers), the FCC's license report and
// the radios' factory firmware, as tools/jarff.py does them
package main

import (
	"bytes"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

const (
	userAgent = "JARFF/1"
	browserUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
	relayMax  = 64 << 20
)

// Addresses that compare.py points at its own test server (-ldflags -X)
var (
	amsatURL  = "https://www.amsat.org/tle/daily-bulletin.txt"
	genmenURL = "https://fjallfoss.fcc.gov/General_Menu_Reports/call_out.cfm"
	cityURL   = "https://nominatim.openstreetmap.org/search"
)

var relayHosts = map[string]bool{"api.brandmeister.network": true, "www.pistar.uk": true, "pistar.uk": true, "tgif.network": true,
	"database.radioid.net": true, "radioid.net": true, "callook.info": true, "data.fcc.gov": true, "www.amsat.org": true,
	"amsat.org": true}

// HTTP/1.1, as the Python helper speaks it; the system's proxy variables apply
var transport = &http.Transport{Proxy: http.ProxyFromEnvironment, TLSNextProto: map[string]func(string, *tls.Conn) http.RoundTripper{}}

type statusError struct {
	code int
	body []byte
}

func (e statusError) Error() string { return fmt.Sprintf("%d %s", e.code, http.StatusText(e.code)) }

func do(req *http.Request, timeout time.Duration, max int64) ([]byte, string, error) {
	c := &http.Client{Timeout: timeout, Transport: transport}
	r, err := c.Do(req)
	if err != nil {
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err // without the address, which may carry what the user looked up
		}
		return nil, "", err
	}
	defer r.Body.Close()
	data, err := io.ReadAll(io.LimitReader(r.Body, max))
	if err != nil {
		return nil, "", err
	}
	if r.StatusCode >= 400 {
		return nil, "", statusError{r.StatusCode, data}
	}
	ctype := r.Header.Get("Content-Type")
	if ctype == "" {
		ctype = "application/octet-stream"
	}
	return data, ctype, nil
}

func fetch(address string, headers map[string]string, timeout time.Duration, max int64) ([]byte, string, error) {
	req, err := http.NewRequest("GET", address, nil)
	if err != nil {
		return nil, "", err
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	return do(req, timeout, max)
}

// "host answered 404 Not Found" or "Couldn't reach host: why"
func siteError(host string, err error) error {
	var se statusError
	if errors.As(err, &se) {
		return rrError(fmt.Sprintf("%s answered %s", host, se))
	}
	return rrError(fmt.Sprintf("Couldn't reach %s: %v", host, err))
}

type relayHit struct {
	at    time.Time
	data  []byte
	ctype string
}

var (
	relayMu    sync.Mutex
	relayCache = map[string]relayHit{}
)

func relay(address string) ([]byte, string, error) {
	u, err := url.Parse(address)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || !relayHosts[strings.ToLower(u.Hostname())] {
		return nil, "", rrError("Not a list this program fetches")
	}
	relayMu.Lock()
	hit, ok := relayCache[address]
	relayMu.Unlock()
	if ok && time.Since(hit.at) < time.Hour {
		return hit.data, hit.ctype, nil
	}
	headers := map[string]string{"User-Agent": userAgent}
	if strings.HasSuffix(u.Hostname(), "fcc.gov") {
		// The FCC's sites turn away requests that don't look like a browser's
		headers = map[string]string{"User-Agent": browserUA, "Accept": "application/json, text/javascript, */*;q=0.1",
			"Accept-Language": "en-US,en;q=0.9", "Referer": "https://www.fcc.gov/"}
	}
	data, ctype, err := fetch(address, headers, time.Minute, relayMax+1)
	if err != nil {
		return nil, "", siteError(u.Hostname(), err)
	}
	if len(data) > relayMax {
		return nil, "", rrError("Too large")
	}
	relayMu.Lock()
	relayCache[address] = relayHit{time.Now(), data, ctype}
	relayMu.Unlock()
	return data, ctype, nil
}

// --- The FCC's "Current Licenses by Callsign" report, for the GMRS check ---

var (
	noMatchRe = regexp.MustCompile(`(?i)No Match for this Callsign`)
	serviceRe = regexp.MustCompile(`(?i)Radio Service:\s*<b>`)
	headingRe = regexp.MustCompile(`(?s)^\s*(.*?)\s*</b>`)
	codeRe    = regexp.MustCompile(`\[([A-Z0-9]{1,4})\]\s*$`)
	rowRe     = regexp.MustCompile(`(?is)licKey=(\d+)[^>]*>\s*<b>\s*([A-Z0-9]+)\s*</b>\s*</a>\s*</td>\s*<td[^>]*>(.*?)</td>`)
	tagRe     = regexp.MustCompile(`<[^>]+>|\s+`)
	spaceRe   = regexp.MustCompile(`\s+`)
	notCallRe = regexp.MustCompile(`[^A-Z0-9]`)
)

func callSign(s string) string {
	s = notCallRe.ReplaceAllString(strings.ToUpper(s), "")
	return s[:min(len(s), 10)]
}

func genmenParse(html, call string) map[string]any {
	licenses := []any{}
	parts := serviceRe.Split(html, -1)
	for _, part := range parts[1:] {
		svc, code := "", ""
		if m := headingRe.FindStringSubmatch(part); m != nil {
			svc = strings.TrimSpace(spaceRe.ReplaceAllString(m[1], " "))
		}
		if m := codeRe.FindStringSubmatch(svc); m != nil {
			code = m[1]
		}
		for _, row := range rowRe.FindAllStringSubmatch(part, -1) {
			if strings.ToUpper(row[2]) != call {
				continue
			}
			licenses = append(licenses, map[string]any{"service": svc, "code": code, "callsign": strings.ToUpper(row[2]),
				"licensee": strings.TrimSpace(tagRe.ReplaceAllString(row[3], " ")), "licKey": row[1]})
		}
	}
	return map[string]any{"found": len(licenses) > 0, "nomatch": noMatchRe.MatchString(html), "licenses": licenses}
}

func genmen(call string) (map[string]any, error) {
	cs := callSign(call)
	if cs == "" {
		return nil, rrError("No call sign")
	}
	body := url.Values{"callsign": {cs}, "sortstring": {", callsign, lic_name"}}.Encode()
	req, err := http.NewRequest("POST", genmenURL, bytes.NewReader([]byte(body)))
	if err != nil {
		return nil, err
	}
	for k, v := range map[string]string{"User-Agent": browserUA, "Content-Type": "application/x-www-form-urlencoded",
		"Accept": "text/html,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9",
		"Referer": "https://fjallfoss.fcc.gov/General_Menu_Reports/callsign.cfm"} {
		req.Header.Set(k, v)
	}
	data, _, err := do(req, 45*time.Second, 2000000)
	if err != nil {
		return nil, siteError("fjallfoss.fcc.gov", err)
	}
	out := genmenParse(strings.ToValidUTF8(string(data), "\uFFFD"), cs)
	if out["found"] != true && out["nomatch"] != true {
		return nil, rrError("fjallfoss.fcc.gov sent a page this program can't read")
	}
	return out, nil
}

// --- The radio's factory firmware, downloaded for the installer ---

// Only these files, from the makers' own download pages (and, for the DM-1701, a community archive pinned to one
// commit and checked by SHA-256). Nothing is shipped; the file is kept in ~/.rfclassic/stock after the first download
const dm1701Archive = "https://raw.githubusercontent.com/daniel5600/BAOFENG-DM1701-Original-Firmware/0641fd3da487e3a44525c6bf7531af2fc84c90bd/"

type stock struct{ url, name, sha string }

var stockFiles = map[string]stock{
	"dm32": {"https://baofeng.s3.amazonaws.com/Baofeng_DM-32UV_Firmware_v1.01.048.zip", "Baofeng_DM-32UV_Firmware_v1.01.048.zip", ""},
	"dm1701": {dm1701Archive + "DM-1701(CSV)-V02.06.bin", "DM-1701(CSV)-V02.06.bin",
		"0314efd4c62625661a2d693261ae682dff8a1b075a30620f3dbda4be065de32d"},
	"dm1701-nocsv": {dm1701Archive + "DM-1701(noCSV)-V02.06.bin", "DM-1701(noCSV)-V02.06.bin",
		"4230c8d0aabf15f3f165c29a118a5f8f9b906a2d9b7d215c1d8a7bc0e3978bd9"},
	"db25d": {"https://radioddity.s3.amazonaws.com/2025-02-10_DB25-D_firmware_update_release_2025-02-10.zip",
		"2025-02-10_DB25-D_firmware_update_release_2025-02-10.zip", ""},
}

func matches(data []byte, sha string) bool {
	sum := sha256.Sum256(data)
	return sha == "" || hex.EncodeToString(sum[:]) == sha
}

func stockFile(key string) (string, []byte, error) {
	f, ok := stockFiles[key]
	if !ok {
		return "", nil, rrError("No factory firmware download for this radio")
	}
	dir := filepath.Join(home(), "stock")
	p := filepath.Join(dir, f.name)
	if data, err := os.ReadFile(p); err == nil && matches(data, f.sha) {
		return f.name, data, nil
	}
	u, err := url.Parse(f.url)
	if err != nil {
		return "", nil, err
	}
	data, _, err := fetch(f.url, map[string]string{"User-Agent": browserUA, "Accept": "*/*"}, 2*time.Minute, 64<<20+1)
	if err != nil {
		return "", nil, siteError(u.Hostname(), err)
	}
	if len(data) > 64<<20 {
		return "", nil, rrError("Too large")
	}
	if !matches(data, f.sha) {
		return "", nil, rrError(fmt.Sprintf("The file from %s isn't the one expected (its SHA-256 differs)", u.Hostname()))
	}
	if os.MkdirAll(dir, 0o700) == nil {
		os.WriteFile(p, data, 0o600) // if it can't be kept, it is used this time
	}
	log.Printf("Factory firmware for %s: %s (%d bytes) from %s", key, f.name, len(data), u.Hostname())
	return f.name, data, nil
}
