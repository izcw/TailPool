package main

import (
	"context"
	"os/exec"
	"path/filepath"
	"strings"
)

// Query AppKit directly. No System Events automation, screen recording or
// access to other windows. Use the primary display when there are several.
func systemWallpaper(ctx context.Context) string {
	const script = `ObjC.import("AppKit");
const screen = $.NSScreen.screens.firstObject;
const url = $.NSWorkspace.sharedWorkspace.desktopImageURLForScreen(screen);
url && url.isFileURL ? ObjC.unwrap(url.path) : "";`
	data, err := exec.CommandContext(ctx, "/usr/bin/osascript", "-l", "JavaScript", "-e", script).Output()
	if err != nil {
		return ""
	}
	path := strings.TrimSuffix(string(data), "\n")
	if !filepath.IsAbs(path) || !localVolume(path) {
		return ""
	}
	// Some built-in wallpapers are symlinks to the corresponding HEIC file.
	resolved, _ := filepath.EvalSymlinks(path)
	return resolved
}
