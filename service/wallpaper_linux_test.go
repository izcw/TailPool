package main

import (
	"context"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestWallpaperLinuxSources(t *testing.T) {
	for value, want := range map[string]string{
		"file:///home/test/Pictures/a%20b.jpg": "/home/test/Pictures/a b.jpg",
		"file://localhost/example.png":         "/example.png",
		"/home/test/壁纸.png":                    "/home/test/壁纸.png",
		"file://remote.invalid/image.jpg":      "",
		"https://example.invalid/image.png":    "",
		"file:relative/path":                   "",
		"":                                     "",
	} {
		if got := wallpaperPath(value); got != want {
			t.Fatalf("path %q got %q", value, got)
		}
	}
	t.Setenv("DISPLAY", "")
	t.Setenv("WAYLAND_DISPLAY", "")
	t.Setenv("XDG_CURRENT_DESKTOP", "KDE")
	dir := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", dir)
	cfg := "[Global]\nImage=/ignore.jpg\n[Containments][17][Wallpaper][org.kde.image][General]\nImage=file:///tmp/forest%20wall.jpg\n"
	must(t, os.WriteFile(filepath.Join(dir, "plasma-org.kde.plasma.desktop-appletsrc"), []byte(cfg), 0600))
	if got := systemWallpaper(t.Context()); got != "" {
		t.Fatal("headless server used a desktop image")
	}
	t.Setenv("WAYLAND_DISPLAY", "privatefiles-test")
	if got := systemWallpaper(t.Context()); got != "/tmp/forest wall.jpg" {
		t.Fatal(got)
	}
}

// Use a private keyfile backend. This never changes the user's settings.
func TestWallpaperGnome(t *testing.T) {
	if executable("/usr/bin/gsettings") == "" {
		t.Skip("no gsettings")
	}
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("GSETTINGS_BACKEND", "keyfile")
	t.Setenv("XDG_CURRENT_DESKTOP", "GNOME")
	t.Setenv("WAYLAND_DISPLAY", "privatefiles-test")
	ctx := t.Context()
	run := func(ctx context.Context, args ...string) string {
		out, err := exec.CommandContext(ctx, "/usr/bin/gsettings", args...).CombinedOutput()
		if err != nil {
			t.Fatalf("gsettings: %v %s", err, out)
		}
		return string(out)
	}
	const schema = "org.gnome.desktop.background"
	const ui = "org.gnome.desktop.interface"
	schemas := run(ctx, "list-schemas")
	if !strings.Contains(schemas, schema+"\n") || !strings.Contains(schemas, ui+"\n") || !strings.Contains(run(ctx, "list-keys", schema), "picture-uri-dark") || !strings.Contains(run(ctx, "list-keys", ui), "color-scheme") {
		t.Skip("no compatible desktop schemas")
	}
	day := filepath.Join(t.TempDir(), "白天 风景.jpg")
	night := filepath.Join(t.TempDir(), "夜间.jpg")
	must(t, os.WriteFile(day, wallpaperSample(t, "lake"), 0600))
	must(t, os.WriteFile(night, wallpaperSample(t, "sunset"), 0600))
	uri := func(path string) string { return (&url.URL{Scheme: "file", Path: path}).String() }
	run(ctx, "set", schema, "picture-options", "zoom")
	run(ctx, "set", schema, "picture-uri", uri(day))
	run(ctx, "set", schema, "picture-uri-dark", uri(night))
	run(ctx, "set", ui, "color-scheme", "default")
	if got := systemWallpaper(ctx); got != day {
		t.Fatalf("light wallpaper %q", got)
	}
	run(ctx, "set", ui, "color-scheme", "prefer-dark")
	if got := systemWallpaper(ctx); got != night {
		t.Fatalf("dark wallpaper %q", got)
	}
	run(ctx, "set", schema, "picture-options", "none")
	if got := systemWallpaper(ctx); got != "" {
		t.Fatal("disabled wallpaper still used")
	}
}
