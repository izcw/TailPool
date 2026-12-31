//go:build linux || darwin

package main

import "golang.org/x/sys/unix"

func systemDisk() *capacity {
	var s unix.Statfs_t
	if unix.Statfs("/", &s) != nil || s.Bsize <= 0 {
		return nil
	}
	return usage(s.Blocks*uint64(s.Bsize), s.Bfree*uint64(s.Bsize))
}
