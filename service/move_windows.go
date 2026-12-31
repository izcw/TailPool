package main

import (
	"io/fs"
	"os"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

func renameExclusive(parent, target *os.File, name, newName string) error {
	n, err := windows.NewNTUnicodeString(name)
	if err != nil {
		return err
	}
	oa := windows.OBJECT_ATTRIBUTES{
		RootDirectory: windows.Handle(parent.Fd()),
		ObjectName:    n, Attributes: windows.OBJ_CASE_INSENSITIVE,
	}
	oa.Length = uint32(unsafe.Sizeof(oa))
	var handle windows.Handle
	var iosb windows.IO_STATUS_BLOCK
	if err := windows.NtCreateFile(&handle, windows.DELETE|windows.SYNCHRONIZE, &oa, &iosb, nil, 0,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, windows.FILE_OPEN,
		windows.FILE_OPEN_REPARSE_POINT|windows.FILE_SYNCHRONOUS_IO_NONALERT, 0, 0); err != nil {
		return err
	}
	defer windows.CloseHandle(handle)
	// FILE_RENAME_INFORMATION with ReplaceIfExists = FALSE. component()
	// caps a name at 255 UTF-16 code units and rejects path separators.
	var info struct {
		Replace   uint32
		Directory windows.Handle
		Length    uint32
		Name      [256]uint16
	}
	encoded, err := windows.UTF16FromString(newName)
	if err != nil || len(encoded) > len(info.Name) {
		return fs.ErrInvalid
	}
	info.Directory = windows.Handle(target.Fd())
	info.Length = uint32((len(encoded) - 1) * 2)
	copy(info.Name[:], encoded)
	size := uint32(unsafe.Offsetof(info.Name)) + info.Length
	err = windows.NtSetInformationFile(handle, &iosb, (*byte)(unsafe.Pointer(&info)), size, windows.FileRenameInformation)
	if err == windows.STATUS_NOT_SAME_DEVICE {
		return syscall.EXDEV
	}
	if err == windows.STATUS_OBJECT_NAME_COLLISION {
		return fs.ErrExist
	}
	return err
}
