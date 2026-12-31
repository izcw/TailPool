package main

import (
	"archive/zip"
	"bytes"
	"context"
	"io"
	"io/fs"
	"path"
	"strings"
)

// A LIVP export is one photo and one short video in a ZIP. Treat the
// contents as bounded streams from the already authorized file. Never
// extract paths, follow links or recursively open another package.
const (
	maxLiveCover   = 48 << 20
	maxLivePackage = maxLiveCover + maxMotionBytes + (2 << 20)
)

func livePackage(name string) bool {
	switch strings.ToLower(path.Ext(name)) {
	case ".livp", ".livephoto", ".live":
		return true
	}
	return false
}

func liveCover(ext string) bool {
	switch ext {
	case ".jpg", ".jpeg", ".jpe", ".heic", ".heif", ".hif", ".avif", ".png":
		return true
	}
	return false
}

type livePart struct {
	reader io.ReaderAt
	length int64
	ext    string
}

// Stored entries support random access without allocating a whole clip.
// For Deflate check the uncompressed length and CRC before using the data.
func packagePart(ctx context.Context, src io.ReaderAt, size int64, movie bool) (livePart, bool) {
	if size < 22 || size > maxLivePackage {
		return livePart{}, false
	}
	index := &metadataReader{previewReader{ctx, src}, 512 << 10}
	pack, err := zip.NewReader(index, size)
	if err != nil || len(pack.File) > 64 {
		return livePart{}, false
	}
	var cover, clip *zip.File
	for _, item := range pack.File {
		name := item.Name
		if !item.Mode().IsRegular() || !fs.ValidPath(name) || strings.ContainsAny(name, "\\:\x00") ||
			strings.HasPrefix(name, "__MACOSX/") || strings.HasPrefix(name, ".") || strings.Contains(name, "/.") {
			continue
		}
		ext := strings.ToLower(path.Ext(name))
		switch {
		case liveCover(ext):
			if cover != nil {
				return livePart{}, false
			}
			cover = item
		case movie && (ext == ".mov" || ext == ".mp4" || ext == ".m4v"):
			if clip != nil {
				return livePart{}, false
			}
			clip = item
		}
	}
	if cover == nil || cover.Flags&1 != 0 {
		return livePart{}, false
	}
	member, limit := cover, uint64(maxLiveCover)
	if movie {
		member, limit = clip, maxMotionBytes
	}
	if member == nil || member.Flags&1 != 0 || member.UncompressedSize64 == 0 ||
		member.UncompressedSize64 > limit || member.CompressedSize64 > limit+(1<<20) {
		return livePart{}, false
	}
	start, err := member.DataOffset()
	if err != nil || start < 0 || start > size-int64(member.CompressedSize64) {
		return livePart{}, false
	}
	result := livePart{length: int64(member.UncompressedSize64), ext: strings.ToLower(path.Ext(member.Name))}
	switch member.Method {
	case zip.Store:
		if member.UncompressedSize64 != member.CompressedSize64 {
			return livePart{}, false
		}
		result.reader = io.NewSectionReader(src, start, result.length)
	case zip.Deflate:
		index.remaining = int(member.CompressedSize64) + (64 << 10)
		r, err := member.Open()
		if err != nil {
			return livePart{}, false
		}
		defer r.Close()
		// Read exactly the declared size and one EOF probe. A malformed
		// compressed stream cannot inflate past the budget.
		data := make([]byte, result.length)
		if _, err = io.ReadFull(r, data); err != nil {
			return livePart{}, false
		}
		var probe [1]byte
		if n, err := r.Read(probe[:]); n != 0 || err != io.EOF {
			return livePart{}, false
		}
		result.reader = bytes.NewReader(data)
	default:
		return livePart{}, false
	}
	return result, true
}

// Some cameras also export an ordinary motion JPEG with the .live suffix.
func liveStill(ctx context.Context, src io.ReaderAt, n int64) (livePart, bool) {
	var signature [128]byte
	count, _ := src.ReadAt(signature[:], 0)
	if ext := liveImageExt(signature[:count]); ext != "" {
		return livePart{src, n, ext}, true
	}
	return packagePart(ctx, src, n, false)
}
