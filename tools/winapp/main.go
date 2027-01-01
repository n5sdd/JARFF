// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// JARFF.exe: the web installer and the Codeplug Editor on this computer, with the RadioReference
// download and the FCC lookups. One program with the site inside it: nothing else to install. It serves on
// 127.0.0.1 only, opens the editor in the browser, shows no window, and stops a little after the last page closes.
// The same service as tools/jarff.py (Mac and Linux); keep the two in step. Built by build.sh
package main

import (
	"archive/zip"
	"bytes"
	_ "embed"
	"encoding/json"
	"flag"
	"fmt"
	"hash/crc32"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

const version = "v1.0 RC1"

//go:embed site.zip
var siteZip []byte

var (
	siteFiles = map[string]*zip.File{}
	siteDirs  = map[string]bool{"": true}
	pingID    string
)

func home() string {
	h, err := os.UserHomeDir()
	if err != nil {
		h = "."
	}
	return filepath.Join(h, ".rfclassic")
}

func loadSite(data []byte) error {
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return err
	}
	for _, f := range z.File {
		if strings.HasSuffix(f.Name, "/") {
			continue
		}
		siteFiles[f.Name] = f
		for d := path.Dir(f.Name); d != "." && d != "/"; d = path.Dir(d) {
			siteDirs[d] = true
		}
	}
	return nil
}

func siteRead(rel string) ([]byte, bool) {
	f := siteFiles[rel]
	if f == nil {
		return nil, false
	}
	r, err := f.Open()
	if err != nil {
		return nil, false
	}
	defer r.Close()
	b, err := io.ReadAll(r)
	return b, err == nil
}

// --- Staying open only while a page is ---

// Every page served gets this script: it says it is open (/__rfc/alive, every 10 s) and that it closed (/__rfc/bye).
// The program stops graceS after the last page closed; a page gone without a word counts as closed after idleS; none
// ever opened: firstS
const (
	graceS = 5 * time.Second
	idleS  = 150 * time.Second
	firstS = 300 * time.Second
)

const pageScript = `<script>(()=>{const id=Math.random().toString(36).slice(2)+Date.now().toString(36);` +
	`const p=()=>fetch("/__rfc/alive",{method:"POST",body:id,keepalive:true}).catch(()=>{});` +
	`const bye=()=>{try{navigator.sendBeacon("/__rfc/bye",id)}catch(e){}};` +
	`p();setInterval(p,10000);addEventListener("pagehide",bye);addEventListener("pageshow",e=>{if(e.persisted)p()});` +
	`})();</script>`

var (
	pagesMu  sync.Mutex
	pages    = map[string]time.Time{}
	anyPage  bool
	lastBye  time.Time
	quit     = make(chan struct{})
	quitOnce sync.Once
)

func stop() { quitOnce.Do(func() { close(quit) }) }

func pageSeen(id string, closed bool) {
	pagesMu.Lock()
	defer pagesMu.Unlock()
	if !closed {
		pages[id] = time.Now()
		anyPage = true
	} else if _, ok := pages[id]; ok {
		delete(pages, id)
		lastBye = time.Now()
	}
}

func idleWatch() {
	start := time.Now()
	for {
		time.Sleep(time.Second)
		now := time.Now()
		pagesMu.Lock()
		for id, last := range pages {
			if now.Sub(last) > idleS {
				delete(pages, id)
				lastBye = now
			}
		}
		done := len(pages) == 0 && ((!anyPage && now.Sub(start) > firstS) || (anyPage && !lastBye.IsZero() && now.Sub(lastBye) >= graceS))
		pagesMu.Unlock()
		if done {
			log.Print("The last page was closed: stopping.")
			stop()
			return
		}
	}
}

// --- The web server ---

var types = map[string]string{".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css",
	".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm",
	".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
	".webp": "image/webp", ".ico": "image/x-icon", ".txt": "text/plain", ".md": "text/markdown", ".xml": "application/xml",
	".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".zip": "application/zip", ".pdf": "application/pdf",
	".csv": "text/csv", ".webmanifest": "application/manifest+json", ".map": "application/json", ".yaml": "text/yaml",
	".yml": "text/yaml", ".wav": "audio/wav", ".mp3": "audio/mpeg"}

func send(w http.ResponseWriter, code int, body []byte, ctype string) {
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(code)
	w.Write(body)
}

func sendText(w http.ResponseWriter, code int, text string) {
	send(w, code, []byte(text), "text/plain; charset=utf-8")
}

func sendJSON(w http.ResponseWriter, code int, v any) {
	b, err := json.Marshal(v)
	if err != nil {
		sendText(w, 500, err.Error())
		return
	}
	send(w, code, b, "application/json")
}

// Only this program's own pages: another web site open in the browser can't use the key or the log through here
func ownOrigin(r *http.Request, port int) bool {
	o := r.Header.Get("Origin")
	return o == "" || o == "http://"+r.Host || o == fmt.Sprintf("http://localhost:%d", port) || o == fmt.Sprintf("http://127.0.0.1:%d", port)
}

func handler(port int) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		// A web site whose name resolves to this computer is refused (DNS rebinding)
		if h, _, err := net.SplitHostPort(r.Host); err != nil || (h != "localhost" && h != "127.0.0.1") {
			sendText(w, 403, "Forbidden")
			return
		}
		switch r.Method {
		case http.MethodGet, http.MethodHead:
			get(w, r)
		case http.MethodPost:
			post(w, r, port)
		default:
			sendText(w, 501, "Not supported")
		}
	}
}

func get(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	switch {
	case strings.HasPrefix(p, "/__rfc/ping"):
		sendText(w, 200, pingID)
	case strings.HasPrefix(p, "/api/amsat-tle"):
		data, _, err := fetch(amsatURL, map[string]string{"User-Agent": userAgent, "Accept": "text/plain"}, 30*time.Second, 1000001)
		if err != nil {
			sendText(w, 502, "AMSAT unreachable: "+err.Error())
			return
		}
		sendText(w, 200, string(data))
	case strings.HasPrefix(p, "/__rfc/prefs"):
		sendJSON(w, 200, prefsRead())
	case strings.HasPrefix(p, "/stock/"):
		name, data, err := stockFile(strings.Trim(p[len("/stock/"):], "/"))
		if err != nil {
			sendText(w, 502, err.Error())
			return
		}
		w.Header().Set("X-File-Name", url.PathEscape(name))
		send(w, 200, data, "application/octet-stream")
	case strings.HasPrefix(p, "/fccgm/"):
		out, err := genmen(r.URL.Query().Get("call"))
		if err != nil {
			sendText(w, 502, err.Error())
			return
		}
		sendJSON(w, 200, out)
	case strings.HasPrefix(p, "/x/"):
		data, ctype, err := relay(r.URL.Query().Get("u"))
		if err != nil {
			sendText(w, 502, err.Error())
			return
		}
		send(w, 200, data, ctype)
	default:
		page(w, p)
	}
}

// A file of the site; a page gets the script that keeps this program running while it is open
func page(w http.ResponseWriter, p string) {
	rel := strings.TrimPrefix(path.Clean("/"+p), "/")
	if siteDirs[rel] {
		if !strings.HasSuffix(p, "/") {
			w.Header().Set("Location", (&url.URL{Path: "/" + rel + "/"}).String())
			w.WriteHeader(301)
			return
		}
		rel = path.Join(rel, "index.html")
	}
	body, ok := siteRead(rel)
	if !ok {
		sendText(w, 404, "Not found")
		return
	}
	ext := strings.ToLower(path.Ext(rel))
	if ext == ".html" {
		i := bytes.LastIndex(body, []byte("</body>"))
		if i < 0 {
			i = len(body)
		}
		body = []byte(string(body[:i]) + pageScript + string(body[i:]))
	}
	ctype := types[ext]
	if ctype == "" {
		ctype = "application/octet-stream"
	}
	send(w, 200, body, ctype)
}

func post(w http.ResponseWriter, r *http.Request, port int) {
	p := r.URL.Path
	read := func(max int64) []byte {
		b, _ := io.ReadAll(io.LimitReader(r.Body, max))
		return b
	}
	switch {
	case strings.HasPrefix(p, "/__rfc/quit"):
		// Another copy of this program (a newer package) asks this one to stop; a web page can't
		if r.Header.Get("Origin") != "" {
			sendText(w, 403, "Forbidden")
			return
		}
		w.WriteHeader(204)
		go func() { time.Sleep(100 * time.Millisecond); stop() }()
	case strings.HasPrefix(p, "/__rfc/alive"), strings.HasPrefix(p, "/__rfc/bye"):
		id := strings.TrimSpace(string(read(40)))
		pageSeen(id, strings.HasPrefix(p, "/__rfc/bye"))
		w.WriteHeader(204)
	case strings.HasPrefix(p, "/__rfc/log"):
		if !ownOrigin(r, port) {
			sendText(w, 403, "Forbidden")
			return
		}
		toolsLog(string(read(256 * 1024)))
		w.WriteHeader(204)
	case strings.HasPrefix(p, "/rr/"), strings.HasPrefix(p, "/__rfc/admin"), strings.HasPrefix(p, "/__rfc/prefs"):
		if !ownOrigin(r, port) {
			sendText(w, 403, "Forbidden")
			return
		}
		var req map[string]any
		body := read(1 << 20)
		if len(body) == 0 {
			body = []byte("{}")
		}
		if err := json.Unmarshal(body, &req); err != nil || req == nil {
			sendJSON(w, 400, map[string]any{"ok": false, "error": "Bad request"})
			return
		}
		switch {
		case strings.HasPrefix(p, "/__rfc/admin"):
			sendJSON(w, 200, adminCheck(req))
		case strings.HasPrefix(p, "/__rfc/prefs"):
			sendJSON(w, 200, prefsWrite(req))
		default:
			res, err := rrCall(req)
			if err != nil {
				code := 200
				msg := err.Error()
				if _, bad := err.(badRequest); bad {
					code, msg = 400, "Bad request: "+msg
				}
				sendJSON(w, code, map[string]any{"ok": false, "error": msg})
				return
			}
			res["ok"] = true
			sendJSON(w, 200, res)
		}
	default:
		sendText(w, 404, "Not found")
	}
}

// --- One copy at a time ---

var local = &http.Client{Timeout: 1500 * time.Millisecond, Transport: &http.Transport{Proxy: nil}}

// What a copy of this program on the port says it is, or ""
func localPing(port int) string {
	c, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", port), 300*time.Millisecond)
	if err != nil {
		return ""
	}
	c.Close()
	r, err := local.Get(fmt.Sprintf("http://127.0.0.1:%d/__rfc/ping", port))
	if err != nil {
		return ""
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(r.Body, 200))
	if r.StatusCode != 200 {
		return ""
	}
	return string(b)
}

func run(first int, noBrowser, stay bool) error {
	if err := loadSite(siteZip); err != nil {
		return fmt.Errorf("The program's pages can't be read: %w", err)
	}
	pingID = fmt.Sprintf("jarff %s %08x", version, crc32.ChecksumIEEE(siteZip))
	// Already running: the same build opens the editor in it; another copy is asked to stop
	answers := make([]string, 20)
	var wg sync.WaitGroup
	for i := range answers {
		wg.Add(1)
		go func(i int) { defer wg.Done(); answers[i] = localPing(first + i) }(i)
	}
	wg.Wait()
	for i, who := range answers {
		port := first + i
		if who == pingID {
			if !noBrowser {
				openBrowser(fmt.Sprintf("http://localhost:%d/codeplug/", port))
			}
			return nil
		}
		if strings.HasPrefix(who, "jarff") || strings.HasPrefix(who, "rfclassic") {
			log.Printf("Another copy (%s) was running on port %d: asking it to stop", who, port)
			if r, err := local.Post(fmt.Sprintf("http://127.0.0.1:%d/__rfc/quit", port), "text/plain", nil); err == nil {
				r.Body.Close()
			}
			for n := 0; n < 20; n++ {
				c, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", port), 100*time.Millisecond)
				if err != nil {
					break
				}
				c.Close()
				time.Sleep(100 * time.Millisecond)
			}
		}
	}
	var ln net.Listener
	var port int
	for port = first; port < first+20; port++ {
		// Not a second listener on a port in use: Windows lets one bind beside another program's "any address" socket
		if c, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", port), 100*time.Millisecond); err == nil {
			c.Close()
			continue
		}
		l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
		if err == nil {
			ln = l
			break
		}
	}
	if ln == nil {
		return fmt.Errorf("No free port from %d to %d", first, first+19)
	}
	srv := &http.Server{Handler: handler(port)}
	failed := make(chan error, 1)
	go func() { failed <- srv.Serve(ln) }()
	log.Printf("JARFF %s is running at http://localhost:%d/", version, port)
	if !noBrowser {
		openBrowser(fmt.Sprintf("http://localhost:%d/codeplug/", port))
	}
	if !stay {
		go idleWatch()
	}
	select {
	case err := <-failed:
		return err
	case <-quit:
		time.Sleep(200 * time.Millisecond)
		return srv.Close()
	}
}

func main() {
	port := flag.Int("port", 8000, "first port to try")
	noBrowser := flag.Bool("no-browser", false, "don't open the browser")
	stay := flag.Bool("stay", false, "keep running after the last page is closed")
	flag.Parse()
	logFile := filepath.Join(home(), "launcher.log")
	if err := os.MkdirAll(home(), 0o700); err == nil {
		mode := os.O_WRONLY | os.O_CREATE | os.O_APPEND
		if s, err := os.Stat(logFile); err == nil && s.Size() > 256<<10 {
			mode = os.O_WRONLY | os.O_CREATE | os.O_TRUNC
		}
		if f, err := os.OpenFile(logFile, mode, 0o600); err == nil {
			log.SetOutput(f)
		}
	}
	if err := run(*port, *noBrowser, *stay); err != nil {
		log.Print(err)
		errorBox(err.Error() + "\n\nThe log: " + logFile)
		os.Exit(1)
	}
}
