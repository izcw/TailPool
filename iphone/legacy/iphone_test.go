package main

import (
	"encoding/json"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"
	"testing/fstest"
)

func TestIPhoneClient(t *testing.T) {
	_, s := seed(t)
	old := phoneClient
	defer func() { phoneClient = old }()
	phoneClient = loadPhone(fstest.MapFS{
		".iphone/project.json": {Data: []byte(`{"id":"build-id","createdAt":"2026-12-30T00:00:00Z","sdkVersion":"58.0.0","slug":"privatefiles-phone","version":"0.5.7"}`)},
		".iphone/iphone.js":    {Data: []byte("app")},
	})
	if phoneClient == nil {
		t.Fatal("project missing")
	}
	for _, format := range []string{"application/expo+json", "application/json", "multipart/mixed"} {
		w := invoke(s, "GET", "/", "", nil, func(r *http.Request) {
			r.Header.Set("expo-platform", "ios")
			r.Header.Set("accept", format)
		})
		ct, options, err := mime.ParseMediaType(w.Header().Get("Content-Type"))
		if err != nil || w.Code != 200 || ct != format || w.Header().Get("expo-protocol-version") != "0" {
			t.Fatal(err, w.Code, w.Header())
		}
		var input io.Reader = w.Body
		if ct == "multipart/mixed" {
			part, err := multipart.NewReader(w.Body, options["boundary"]).NextPart()
			if err != nil || part.FormName() != "manifest" {
				t.Fatal(err)
			}
			input = part
		}
		var project struct {
			LaunchAsset    struct{ URL string }
			RuntimeVersion string
			Extra          struct {
				ExpoClient struct{ HostURI string }
				ExpoGo     struct{ MainModuleName string }
			}
		}
		if err = json.NewDecoder(input).Decode(&project); err != nil {
			t.Fatal(err)
		}
		if project.RuntimeVersion != "exposdk:58.0.0" || project.Extra.ExpoClient.HostURI != testHost || project.Extra.ExpoGo.MainModuleName != "index.tsx" || project.LaunchAsset.URL != "http://"+testHost+"/api/iphone.bundle?v=build-id" {
			t.Fatal(project)
		}
	}
	if w := invoke(s, "GET", "/api/iphone.bundle", "", nil); w.Code != 200 || w.Body.String() != "app" {
		t.Fatal(w.Code)
	}
	for _, path := range []string{"/", "/api/iphone.bundle"} {
		w := invoke(s, "GET", path, "", nil, func(r *http.Request) { r.Header.Set("Expo-Platform", "ios"); r.RemoteAddr = "100.80.11.23:12345" })
		if w.Code != 403 {
			t.Fatal(path, w.Code)
		}
	}
	if w := invoke(s, "GET", "/.iphone/iphone.js", "", nil); w.Code != 404 {
		t.Fatal(w.Code)
	}
	if w := invoke(s, "GET", "/api/device", "", nil); !strings.Contains(w.Body.String(), `"iphone":true`) {
		t.Fatal(w.Body.String())
	}
	phoneClient = loadPhone(fstest.MapFS{})
	if w := invoke(s, "GET", "/api/iphone.bundle", "", nil); w.Code != 404 {
		t.Fatal(w.Code)
	}
}
