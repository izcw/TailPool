package main

import (
	"io/fs"
	"syscall"
)

func fileStamp(info fs.FileInfo) (uint64, uint64, uint64) {
	st := info.Sys().(*syscall.Win32FileAttributeData)
	return uint64(st.CreationTime.Nanoseconds()), 0, 0
}
