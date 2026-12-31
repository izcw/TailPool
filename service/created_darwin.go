package main

import (
	"os"
	"syscall"
)

// Use the authorized file handle. Never substitute modification time for birth time.
func createdMillis(f *os.File, info os.FileInfo) int64 {
	if st, ok := info.Sys().(*syscall.Stat_t); ok {
		return st.Birthtimespec.Nano() / 1e6
	}
	return 0
}
