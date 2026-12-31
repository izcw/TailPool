package main

import (
	"os"

	"golang.org/x/sys/unix"
)

func renameExclusive(parent, target *os.File, name, newName string) error {
	return unix.RenameatxNp(int(parent.Fd()), name, int(target.Fd()), newName, unix.RENAME_EXCL)
}
