// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
// What the pages keep on this computer, in ~/.rfclassic: the same files as tools/jarff.py, so settings carry over
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

var filesMu sync.Mutex

// Written whole to a new file, then moved over the old one
func writeFile(name string, data []byte) error {
	if err := os.MkdirAll(home(), 0o700); err != nil {
		return err
	}
	p := filepath.Join(home(), name)
	if err := os.WriteFile(p+".tmp", data, 0o600); err != nil {
		return err
	}
	return os.Rename(p+".tmp", p)
}

func readJSON(name string) map[string]any {
	v := map[string]any{}
	if b, err := os.ReadFile(filepath.Join(home(), name)); err != nil || json.Unmarshal(b, &v) != nil || v == nil {
		return map[string]any{}
	}
	return v
}

// The tools' own log (steps and errors, never codeplug data), cut to its last half past 2 MB
func toolsLog(text string) {
	if text == "" {
		return
	}
	filesMu.Lock()
	defer filesMu.Unlock()
	if os.MkdirAll(home(), 0o700) != nil {
		return
	}
	p := filepath.Join(home(), "tools.log")
	if b, err := os.ReadFile(p); err == nil && len(b) > 2000000 {
		os.WriteFile(p, b[len(b)-1000000:], 0o600)
	}
	f, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	if !strings.HasSuffix(text, "\n") {
		text += "\n"
	}
	f.WriteString(text)
}

// The Codeplug Editor's remembered choices (site/static/js/editor/prefs.js)
func prefsRead() map[string]any {
	filesMu.Lock()
	defer filesMu.Unlock()
	return readJSON("prefs.json")
}

func prefsWrite(req map[string]any) map[string]any {
	filesMu.Lock()
	defer filesMu.Unlock()
	p := readJSON("prefs.json")
	n := 0
	for k, v := range req {
		if n++; n > 50 || len(k) > 40 {
			continue
		}
		switch v.(type) {
		case string, float64, bool:
			if len(fmt.Sprint(v)) <= 200 {
				p[k] = v
			}
		}
	}
	b, err := json.Marshal(p)
	if err != nil || writeFile("prefs.json", b) != nil {
		return map[string]any{"ok": false}
	}
	return map[string]any{"ok": true}
}

// The editor's administrator code and its lock (site/static/js/editor/guard.js). Only the codes' SHA-256 are here
const (
	adminSHA256  = "7a7f04c0aa384e6ed4890273c07683c942e373f23e78e39e9418f9792e9a798d"
	masterSHA256 = "5cfaae462bf88066c36bed21fb07bbee16acf6b110840f57c7b2a760dbc80919"
	adminTries   = 3
)

var masterWaits = []float64{15 * 60, 60 * 60, 3 * 3600, 6 * 3600, 12 * 3600, 23*3600 + 59*60}

type adminState struct {
	Wrong    int     `json:"wrong"`
	Locked   bool    `json:"locked"`
	Mwrong   int     `json:"mwrong"`
	Lockouts int     `json:"lockouts"`
	Until    float64 `json:"until"`
}

func adminCheck(req map[string]any) map[string]any {
	kind, _ := req["kind"].(string)
	code, _ := req["code"].(string)
	sum := sha256.Sum256([]byte(strings.TrimSpace(code)))
	digest := hex.EncodeToString(sum[:])
	filesMu.Lock()
	defer filesMu.Unlock()
	var st adminState
	if b, err := os.ReadFile(filepath.Join(home(), "admin-lock.json")); err != nil || json.Unmarshal(b, &st) != nil {
		st = adminState{}
	}
	keep := func() {
		b, _ := json.Marshal(st)
		writeFile("admin-lock.json", b)
	}
	answer := func(ok bool, wait int) map[string]any {
		return map[string]any{"ok": ok, "locked": st.Locked, "wait_s": wait}
	}
	now := float64(time.Now().UnixNano()) / 1e9
	wait := int(math.Max(0, math.Floor(st.Until-now+0.999)))
	switch {
	case kind == "lock" && !st.Locked:
		// the browser knew of a lock this file didn't (the file was removed): it holds here too
		st.Locked = true
		keep()
	case kind == "admin" && !st.Locked:
		if digest == adminSHA256 {
			st.Wrong = 0
			keep()
			return answer(true, 0)
		}
		st.Wrong++
		st.Locked = st.Wrong >= adminTries
		keep()
	case kind == "master" && st.Locked && wait == 0:
		if digest == masterSHA256 {
			st = adminState{}
			keep()
			return answer(true, 0)
		}
		st.Mwrong++
		if st.Mwrong >= adminTries {
			st.Mwrong = 0
			st.Until = now + masterWaits[min(st.Lockouts, len(masterWaits)-1)]
			st.Lockouts++
			wait = int(math.Floor(st.Until - now + 0.999))
		}
		keep()
	}
	return answer(false, wait)
}
