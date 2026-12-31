package main

import (
	"os"
	"syscall"
)

// Use the authorized file handle. Never substitute modification time for birth time.
func createdMillis(f *os.File, info os.FileInfo) int64 {
	if st, ok := info.Sys().(*syscall.Win32FileAttributeData); ok && (st.CreationTime.LowDateTime != 0 || st.CreationTime.HighDateTime != 0) {
		return st.CreationTime.Nanoseconds() / 1e6
	}
	return 0
}
