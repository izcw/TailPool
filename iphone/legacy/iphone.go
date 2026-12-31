package main

import (
	"encoding/json"
	"io/fs"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"strings"
)

// A local, self-contained Expo Go project. No management session, filesystem
// paths, pairing secrets, project source maps or third-party API are involved.
type phoneProject struct {
	ID      string `json:"id"`
	Version string `json:"version"`
	SDK     string `json:"sdkVersion"`
	Slug    string `json:"slug"`
	Created string `json:"createdAt"`
	files   fs.FS
}

var phoneClient = loadPhone(assets)

func loadPhone(files fs.FS) *phoneProject {
	info, err := fs.ReadFile(files, ".iphone/project.json")
	var app phoneProject
	if err != nil || json.Unmarshal(info, &app) != nil || app.ID == "" || app.Slug == "" || app.Version == "" || app.SDK == "" || app.Created == "" {
		return nil
	}
	stat, err := fs.Stat(files, ".iphone/iphone.js")
	if err != nil || stat.Size() == 0 || !stat.Mode().IsRegular() {
		return nil
	}
	app.files = files
	return &app
}

func phoneManifestRequest(r *http.Request) bool {
	switch r.URL.Path {
	case "/", "/manifest", "/index.exp":
		return r.Method == "GET" && strings.EqualFold(r.Header.Get("Expo-Platform"), "ios")
	}
	return false
}

func (p *phoneProject) serve(w http.ResponseWriter, r *http.Request, addr string) {
	if p == nil {
		http.NotFound(w, r)
		return
	}
	if r.URL.Path == "/api/iphone.bundle" {
		file, err := fs.ReadFile(p.files, ".iphone/iphone.js")
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/javascript")
		_, _ = w.Write(file)
		return
	}
	if !phoneManifestRequest(r) {
		http.NotFound(w, r)
		return
	}
	data, _ := json.Marshal(fields{
		"id": p.ID, "createdAt": p.Created, "runtimeVersion": "exposdk:" + p.SDK,
		"launchAsset": fields{"key": "bundle", "contentType": "application/javascript", "url": "http://" + addr + "/api/iphone.bundle?v=" + p.ID},
		"assets":      []string{}, "metadata": fields{},
		"extra": fields{
			"eas": fields{}, "scopeKey": "@anonymous/" + p.Slug + "-" + versionForID(addr),
			"expoClient": fields{"name": "PrivateFiles", "slug": p.Slug, "version": p.Version, "sdkVersion": p.SDK, "platforms": []string{"ios"}, "hostUri": addr},
			"expoGo":     fields{"debuggerHost": addr, "developer": fields{"tool": "expo-cli"}, "packagerOpts": fields{"dev": false}, "mainModuleName": "index.tsx"},
		},
	})
	h := w.Header()
	h.Set("Expo-Protocol-Version", "0")
	h.Set("Expo-Sfv-Version", "0")
	h.Set("Vary", "Accept, Expo-Platform")
	accept := r.Header.Get("Accept")
	if strings.Contains(accept, "multipart/mixed") {
		body := multipart.NewWriter(w)
		h.Set("Content-Type", "multipart/mixed; boundary="+body.Boundary())
		part, err := body.CreatePart(textproto.MIMEHeader{"Content-Disposition": {`form-data; name="manifest"; filename="manifest"`}, "Content-Type": {"application/json"}})
		if err == nil {
			_, _ = part.Write(data)
		}
		_ = body.Close()
		return
	}
	h.Set("Content-Type", "application/expo+json")
	if !strings.Contains(accept, "application/expo+json") && strings.Contains(accept, "application/json") {
		h.Set("Content-Type", "application/json")
	}
	_, _ = w.Write(data)
}
