package main

import (
	"bufio"
	"context"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// Read the active desktop's preference, not a theme default on a headless
// file server. Only local file paths leave the platform adapter.
func systemWallpaper(ctx context.Context) string {
	if os.Getenv("DISPLAY") == "" && os.Getenv("WAYLAND_DISPLAY") == "" {
		return ""
	}
	desktop := strings.ToLower(os.Getenv("XDG_CURRENT_DESKTOP") + ":" + os.Getenv("DESKTOP_SESSION"))
	switch {
	case strings.Contains(desktop, "xfce"):
		data, err := exec.CommandContext(ctx, "/usr/bin/xfconf-query", "-c", "xfce4-desktop", "-lv").Output()
		if err == nil {
			for line := range strings.SplitSeq(string(data), "\n") {
				key, value, _ := strings.Cut(line, " ")
				if strings.HasPrefix(key, "/backdrop/") && (strings.HasSuffix(key, "/workspace0/last-image") || strings.HasSuffix(key, "/image-path")) {
					return wallpaperPath(strings.TrimSpace(value))
				}
			}
		}
		return ""
	case strings.Contains(desktop, "kde") || strings.Contains(desktop, "plasma"):
		dir, err := os.UserConfigDir()
		if err != nil {
			return ""
		}
		path := filepath.Join(dir, "plasma-org.kde.plasma.desktop-appletsrc")
		if wallpaperFile(path) == nil {
			return ""
		}
		f, err := os.Open(path)
		if err != nil {
			return ""
		}
		defer f.Close()
		return plasmaWallpaper(io.LimitReader(f, 2<<20))
	}
	get := func(schema, key string) string {
		out, err := exec.CommandContext(ctx, "/usr/bin/gsettings", "get", schema, key).Output()
		if err != nil {
			return ""
		}
		return strings.Trim(strings.TrimSpace(string(out)), "'\"")
	}
	schema := "org.gnome.desktop.background"
	key := "picture-uri"
	switch {
	case strings.Contains(desktop, "cinnamon"):
		schema = "org.cinnamon.desktop.background"
	case strings.Contains(desktop, "mate"):
		schema, key = "org.mate.background", "picture-filename"
	}
	if get(schema, "picture-options") == "none" {
		return ""
	}
	if schema == "org.gnome.desktop.background" && get("org.gnome.desktop.interface", "color-scheme") == "prefer-dark" {
		if dark := get(schema, "picture-uri-dark"); dark != "" {
			return wallpaperPath(dark)
		}
	}
	return wallpaperPath(get(schema, key))
}

func plasmaWallpaper(r io.Reader) string {
	scanner := bufio.NewScanner(r)
	active := false
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if strings.HasPrefix(line, "[") {
			active = strings.HasPrefix(line, "[Containments][") && strings.HasSuffix(line, "][Wallpaper][org.kde.image][General]")
		} else if active && strings.HasPrefix(line, "Image=") {
			return wallpaperPath(strings.TrimPrefix(line, "Image="))
		}
	}
	return ""
}

func wallpaperPath(value string) string {
	if filepath.IsAbs(value) {
		return value
	}
	u, err := url.Parse(value)
	if err != nil || u.Scheme != "file" || u.User != nil || u.Host != "" && u.Host != "localhost" || !filepath.IsAbs(u.Path) {
		return ""
	}
	return u.Path
}
