package main

import (
	"golang.org/x/sys/unix"
	"strings"
)

func localVolume(name string) bool {
	for _, root := range []string{"/dev", "/proc", "/sys", "/run"} {
		if name == root || strings.HasPrefix(name, root+"/") {
			return false
		}
	}
	var st unix.Statfs_t
	if unix.Statfs(name, &st) != nil {
		return false
	}
	switch uint32(st.Type) {
	case unix.NFS_SUPER_MAGIC, unix.CIFS_SUPER_MAGIC, unix.SMB_SUPER_MAGIC, unix.PROC_SUPER_MAGIC, unix.SYSFS_MAGIC, unix.SMB2_SUPER_MAGIC, unix.V9FS_MAGIC, unix.CODA_SUPER_MAGIC, unix.AFS_SUPER_MAGIC:
		return false
	}
	return true
}
