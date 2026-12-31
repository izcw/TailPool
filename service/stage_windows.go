package main

import (
	"os"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Keep a handle without FILE_SHARE_DELETE for the duration of a transfer.
// A directory moved out from under an open Root can otherwise leave an
// unreachable partial file on Windows-compatible filesystems.
func holdDestination(dir *os.Root) (func(), error) {
	parent, err := dir.Open(".")
	if err != nil {
		return nil, err
	}
	defer parent.Close()
	// An empty NT name reopens the directory itself, relative to the handle.
	name, err := windows.NewNTUnicodeString("")
	if err != nil {
		return nil, err
	}
	oa := windows.OBJECT_ATTRIBUTES{
		RootDirectory: windows.Handle(parent.Fd()),
		ObjectName:    name,
	}
	oa.Length = uint32(unsafe.Sizeof(oa))
	var h windows.Handle
	var status windows.IO_STATUS_BLOCK
	err = windows.NtCreateFile(&h, windows.FILE_LIST_DIRECTORY|windows.SYNCHRONIZE,
		&oa, &status, nil, 0, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE,
		windows.FILE_OPEN, windows.FILE_DIRECTORY_FILE|windows.FILE_SYNCHRONOUS_IO_NONALERT, 0, 0)
	if err != nil {
		return nil, err
	}
	return func() { _ = windows.CloseHandle(h) }, nil
}
