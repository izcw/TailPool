package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// A transfer is never written through a public filename. Publish only after
// validation and sync, using the same no-replace primitive as a file move.
const stagePrefix = ".tailpool-"
const stageSuffix = ".part"

func stagingName(name string) bool {
	return len(name) == len(stagePrefix)+22+len(stageSuffix) &&
		strings.EqualFold(name[:len(stagePrefix)], stagePrefix) &&
		strings.EqualFold(name[len(name)-len(stageSuffix):], stageSuffix)
}

type stagedFile struct {
	dir      *os.Root
	name     string
	file     *os.File
	original fs.FileInfo
	release  func()
}

func startFile(dir *os.Root, mode int) (*stagedFile, error) {
	release, err := holdDestination(dir)
	if err != nil {
		return nil, err
	}
	temp := stagePrefix + randomToken(16) + stageSuffix
	f, err := dir.OpenFile(temp, os.O_CREATE|os.O_EXCL|mode, 0600)
	if err != nil {
		release()
		return nil, err
	}
	st, err := f.Stat()
	if err != nil {
		f.Close()
		release()
		return nil, err
	}
	return &stagedFile{dir: dir, name: temp, file: f, original: st, release: release}, nil
}

func (s *stagedFile) discard() {
	defer s.release()
	if s.file != nil {
		s.file.Close()
	}
	if s.name == "" {
		return
	}
	// Never remove a different file placed at the temporary name.
	if now, e := s.dir.Lstat(s.name); e == nil && os.SameFile(s.original, now) {
		_ = s.dir.Remove(s.name)
	}
}

func (s *stagedFile) publish(ctx context.Context, original string, numberDuplicates bool) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if err := s.file.Sync(); err != nil {
		return "", err
	}
	written, err := s.file.Stat()
	if err != nil {
		return "", err
	}
	err = s.file.Close()
	s.file = nil
	if err != nil {
		return "", err
	}
	parent, err := s.dir.Open(".")
	if err != nil {
		return "", err
	}
	defer parent.Close()
	now, err := s.dir.Lstat(s.name)
	if err != nil || redirect(now) || !os.SameFile(written, now) || written.Size() != now.Size() {
		return "", fs.ErrInvalid
	}
	name := original
	for n := 1; n <= 1000; n++ {
		if n > 1 {
			suffix := filepath.Ext(original)
			if suffix == original {
				suffix = ""
			}
			name = fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(original, suffix), n, suffix)
			if !component(name) {
				return "", fs.ErrInvalid
			}
		}
		if err = ctx.Err(); err != nil {
			return "", err
		}
		err = renameExclusive(parent, parent, s.name, name)
		if err == nil {
			s.name = ""
			return name, nil
		}
		if !numberDuplicates || !errors.Is(err, fs.ErrExist) {
			return "", err
		}
	}
	return "", fs.ErrExist
}

// A directory may have been renamed or removed while a large file was in
// flight. Do not publish into a detached directory or a recovery tree.
func stillDestination(root *os.Root, relative string, opened *os.Root) bool {
	before, err := opened.Stat(".")
	if err != nil {
		return false
	}
	after, err := root.Lstat(relative)
	return err == nil && !redirect(after) && os.SameFile(before, after)
}
