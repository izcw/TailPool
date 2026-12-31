package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
)

// Only an opaque drive identifier and a short display name go over the
// network. Re-discover disks on every request so inserting or replacing a
// removable disk never reuses a selection made on its predecessor.
type diskRoot struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	path string
}

func (d diskRoot) open() (*os.Root, string, error) {
	info, err := os.Lstat(d.path)
	if err != nil || !info.IsDir() || redirect(info) || !filepath.IsAbs(d.path) || !localVolume(d.path) {
		return nil, "", errStorage
	}
	canonical, err := filepath.EvalSymlinks(d.path)
	if err != nil || !strings.EqualFold(canonical, filepath.Clean(d.path)) {
		return nil, "", errStorage
	}
	root, err := os.OpenRoot(d.path)
	if err != nil {
		return nil, "", errStorage
	}
	current, err := root.Stat(".")
	if err != nil || !os.SameFile(info, current) {
		root.Close()
		return nil, "", errStorage
	}
	version := directoryVersion(root)
	if version == "" {
		root.Close()
		return nil, "", errStorage
	}
	return root, versionForID(d.path + "\x00" + version), nil
}

func (m *manager) drives() []diskRoot {
	list := systemDrives
	if m.diskRoots != nil {
		list = m.diskRoots
	}
	drives := []diskRoot{}
	for _, d := range list() {
		root, id, err := d.open()
		if err != nil {
			continue
		}
		root.Close()
		d.ID = id
		drives = append(drives, d)
	}
	return drives
}

func diskComponent(name string) bool {
	return component(name) && !strings.HasPrefix(name, ".") && !strings.HasPrefix(name, "$")
}

func within(path, base string) bool {
	if base == "" {
		return false
	}
	relative, err := filepath.Rel(strings.ToLower(filepath.Clean(base)), strings.ToLower(filepath.Clean(path)))
	return err == nil && relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator))
}

type diskAccess struct {
	cfg             settings
	settingsDir     string
	downloads       string
	legacyDownloads string
}

func (m *manager) diskAccessLocked() diskAccess {
	a := diskAccess{cfg: m.cfg.clone(), downloads: m.defaultDownloads}
	// Keep the previous default private even after changing the download folder name.
	if a.downloads != "" {
		a.legacyDownloads = filepath.Join(filepath.Dir(a.downloads), "PrivateFiles")
	}
	if m.file != "" {
		a.settingsDir = filepath.Dir(m.file)
	}
	return a
}

func (a diskAccess) excluded(path string) bool {
	return a.cfg.insideShare(path) || within(path, a.settingsDir) || within(path, a.downloads) || within(path, a.legacyDownloads) || within(path, a.cfg.Downloads.Path)
}

// An ancestor can be traversable without being publishable. This lets a
// phone reach e.g. D:\Users\Me\Photos without publishing a user profile,
// application settings, or an existing read-only share inside a new one.
func (a diskAccess) canShare(path string) bool {
	if userContainer(path) || a.excluded(path) {
		return false
	}
	for _, protected := range []string{a.settingsDir, a.downloads, a.legacyDownloads, a.cfg.Downloads.Path} {
		if protected != "" && overlaps(protected, path) {
			return false
		}
	}
	for _, f := range a.cfg.Folders {
		if overlaps(path, f.Path) {
			return false
		}
	}
	return true
}

var errChooseSubfolder = errors.New("请选择具体的子文件夹，不能共享整个磁盘、用户目录或包含已有共享的目录。")

// Check every path component, including paths supplied without a prior GET.
// All operations below a volume are relative to an opened directory handle.
func (a diskAccess) storageDir(input shareChoice, local bool, drives []diskRoot) (*os.Root, string, error) {
	if input.Local != "" {
		if !local || input.Storage != "" || input.Path != "" {
			return nil, "", errStorage
		}
		roots, err := openShares([]selection{{Path: input.Local}})
		if err != nil {
			return nil, "", err
		}
		return roots[0].dir, roots[0].source, nil
	}
	for _, d := range drives {
		if input.Storage == "" || d.ID != input.Storage {
			continue
		}
		root, id, err := d.open()
		if err != nil {
			return nil, "", errStorage
		}
		defer root.Close()
		if id != d.ID || len(input.Path) > 16384 || a.excluded(d.path) {
			return nil, "", errStorage
		}
		rel := "."
		if input.Path != "" {
			for part := range strings.SplitSeq(input.Path, "/") {
				if !diskComponent(part) {
					return nil, "", errStorage
				}
				rel = filepath.Join(rel, part)
				full := filepath.Join(d.path, rel)
				info, e := root.Lstat(rel)
				if e != nil || !info.IsDir() || redirect(info) || privateDirectory(full, info) || !canonicalComponent(full) || a.excluded(full) || !localVolume(full) {
					return nil, "", errStorage
				}
			}
		}
		child, err := root.OpenRoot(rel)
		if err != nil {
			return nil, "", errStorage
		}
		return child, filepath.Join(d.path, rel), nil
	}
	return nil, "", errStorage
}
