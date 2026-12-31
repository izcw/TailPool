package main

import (
	"os"

	"golang.org/x/sys/unix"
)

func renameExclusive(parent, target *os.File, name, newName string) error {
	return unix.Renameat2(int(parent.Fd()), name, int(target.Fd()), newName, unix.RENAME_NOREPLACE)
}
