//go:build !windows

package main

import "os"

// Directory-relative operations remain valid across renames on Unix.
func holdDestination(dir *os.Root) (func(), error) { return func() {}, nil }
