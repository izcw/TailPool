package main

import (
	"golang.org/x/sys/unix"
	"os"
)

// Use the authorized file handle. Never substitute modification time for birth time.
func createdMillis(f *os.File, info os.FileInfo) int64 {
	var st unix.Statx_t
	if unix.Statx(int(f.Fd()), "", unix.AT_EMPTY_PATH, unix.STATX_BTIME, &st) == nil && st.Mask&unix.STATX_BTIME != 0 {
		return st.Btime.Sec*1000 + int64(st.Btime.Nsec)/1e6
	}
	return 0
}
