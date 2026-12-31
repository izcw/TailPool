package main

import (
	"golang.org/x/sys/windows"
	"os"
)

func freeSpace(root *os.Root) (int64, error) {
	var avail uint64
	err := windows.GetDiskFreeSpaceEx(u16(root.Name()), &avail, nil, nil)
	return int64(avail), err
}
