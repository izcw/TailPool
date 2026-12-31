package main

import (
	"io/fs"
	"syscall"
)

func fileStamp(info fs.FileInfo) (uint64, uint64, uint64) {
	st := info.Sys().(*syscall.Stat_t)
	return uint64(st.Dev), st.Ino, uint64(st.Ctimespec.Nano())
}
