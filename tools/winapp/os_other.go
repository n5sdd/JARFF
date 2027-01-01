// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Davidson (N5SDD a RadioFoundry Fork)
//go:build !windows

// Only for the tests (compare.py): the released program is the Windows one
package main

import (
	"fmt"
	"os"
)

func openBrowser(url string) { fmt.Println("open", url) }

func errorBox(text string) { fmt.Fprintln(os.Stderr, text) }
