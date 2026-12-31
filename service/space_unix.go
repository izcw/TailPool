//go:build linux || darwin

package main

import (
	"golang.org/x/sys/unix"
	"os"
)

func freeSpace(root *os.Root) (int64, error) {
	f, e := root.Open(".")
	if e != nil {
		return 0, e
	}
	defer f.Close()
	var stat unix.Statfs_t
	err := unix.Fstatfs(int(f.Fd()), &stat)
	return int64(stat.Bavail) * int64(stat.Bsize), err
}
