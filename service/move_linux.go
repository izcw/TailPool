package main

import (
	"os"

	"golang.org/x/sys/unix"
)

func renameExclusive(parent, target *os.File, name string) error {
	return unix.Renameat2(int(parent.Fd()), name, int(target.Fd()), name, unix.RENAME_NOREPLACE)
}
