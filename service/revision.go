package main

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"io"
	"io/fs"
	"net/http"
	"os"
	"runtime"
)

// Keep high-resolution file metadata and object identity out of JSON. A tag
// from a listing distinguishes replacements even if a sync client restores
// the visible modification time. Older clients only supplied "changed".
func itemRevision(info fs.FileInfo) string {
	var input [48]byte
	binary.LittleEndian.PutUint64(input[:], uint64(info.ModTime().UnixNano()))
	binary.LittleEndian.PutUint64(input[8:], uint64(info.Size()))
	binary.LittleEndian.PutUint64(input[16:], uint64(info.Mode()))
	a, b, c := fileStamp(info)
	binary.LittleEndian.PutUint64(input[24:], a)
	binary.LittleEndian.PutUint64(input[32:], b)
	binary.LittleEndian.PutUint64(input[40:], c)
	sum := sha256.Sum256(input[:])
	return hex.EncodeToString(sum[:16])
}

// Windows may keep the creation time of a replaced file. Directory entries
// lack the file index, so obtain it only for the returned page, not every
// entry in a large directory. Fail closed if a listed object can't be verified.
func pathRevision(root *os.Root, name, meta string) string {
	if runtime.GOOS != "windows" {
		return meta
	}
	f, err := root.Open(name)
	if err != nil {
		return "unavailable"
	}
	defer f.Close()
	id, err := directoryID(f)
	if err != nil || id == "" {
		return "unavailable"
	}
	return transferIdentity(meta, id)
}

func staleRevision(r *http.Request, root *os.Root, name string, info fs.FileInfo) bool {
	v := r.URL.Query().Get("revision")
	return v != "" && (v == "unavailable" || v != pathRevision(root, name, itemRevision(info)))
}

// A small editable document is served from the exact snapshot hashed here.
func editTag(info fs.FileInfo, data []byte) string {
	digest := sha256.Sum256(data)
	return `"` + itemRevision(info) + "-" + hex.EncodeToString(digest[:]) + `"`
}

// Withhold the last chunk if a local writer changed the source mid-stream.
// Otherwise a peer could receive Content-Length bytes from two revisions
// and publish a broken file before the sender notices the change.
type snapshotReader struct {
	f         *os.File
	version   string
	remaining int64
}

func readSnapshot(f *os.File, info fs.FileInfo) *snapshotReader {
	return &snapshotReader{f: f, version: itemRevision(info), remaining: info.Size()}
}

func (s *snapshotReader) Read(buf []byte) (int, error) {
	if s.remaining <= 0 {
		return 0, io.EOF
	}
	n, err := s.f.Read(buf[:min(int64(len(buf)), s.remaining)])
	s.remaining -= int64(n)
	if s.remaining == 0 {
		now, e := s.f.Stat()
		if e != nil || itemRevision(now) != s.version {
			return 0, io.ErrUnexpectedEOF
		}
	} else if err == io.EOF {
		return n, io.ErrUnexpectedEOF
	}
	return n, err
}
