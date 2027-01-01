// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
package main

import (
	"log"
	"os/exec"
	"strings"
	"syscall"
	"unsafe"
)

// The address in the default browser, as a double-click on a link would
// The editor opens in a window of its own, with no address bar, when the default browser can do that (Chrome, Edge,
// Brave: their --app option). The default browser and no other: what the editor saves is kept by the browser, so another
// one wouldn't show the saved codeplugs. Any other default browser, or a failure: an ordinary tab, as before
func openBrowser(url string) {
	exe, id := appBrowser()
	if exe != "" {
		log.Printf("Opening a window of its own: %s (%s)", exe, id)
		if err := exec.Command(exe, "--app="+url).Start(); err == nil {
			return
		} else {
			log.Print(err)
		}
	}
	log.Printf("Opening an ordinary tab (default browser: %q)", id)
	if err := exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start(); err != nil {
		log.Print(err)
		errorBox("Open this address in Chrome or Edge:\n\n" + url)
	}
}

// The default browser's program if it has the --app option (else ""), and the name Windows knows the default by.
// Newer Windows 11 keeps the choice under UserChoiceLatest, so that is read first
func appBrowser() (string, string) {
	const http = `Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\`
	id := regString(syscall.HKEY_CURRENT_USER, http+`UserChoiceLatest\ProgId`, "ProgId")
	if id == "" {
		id = regString(syscall.HKEY_CURRENT_USER, http+`UserChoice`, "ProgId")
	}
	// "C:\...\chrome.exe" --single-argument %1
	parts := strings.SplitN(regString(syscall.HKEY_CLASSES_ROOT, id+`\shell\open\command`, ""), `"`, 3)
	if id == "" || len(parts) != 3 || parts[0] != "" {
		return "", id
	}
	name := strings.ToLower(parts[1][strings.LastIndex(parts[1], `\`)+1:])
	if name != "chrome.exe" && name != "msedge.exe" && name != "brave.exe" {
		return "", id
	}
	return parts[1], id
}

// A string value from the registry, "" when there is none
func regString(root syscall.Handle, path, name string) string {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return ""
	}
	n, err := syscall.UTF16PtrFromString(name)
	if err != nil {
		return ""
	}
	var key syscall.Handle
	if syscall.RegOpenKeyEx(root, p, 0, syscall.KEY_READ, &key) != nil {
		return ""
	}
	defer syscall.RegCloseKey(key)
	var buf [1024]uint16
	var kind uint32
	size := uint32(len(buf) * 2)
	if syscall.RegQueryValueEx(key, n, nil, &kind, (*byte)(unsafe.Pointer(&buf[0])), &size) != nil {
		return ""
	}
	return syscall.UTF16ToString(buf[:])
}

func errorBox(text string) {
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString("JARFF")
	syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), 0x10)
}
