package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCheckHealth(t *testing.T) {
	for _, status := range []int{http.StatusOK, http.StatusServiceUnavailable} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodHead {
				t.Errorf("health check used %s, want HEAD", r.Method)
			}
			w.WriteHeader(status)
		}))
		t.Cleanup(server.Close)
		if err := checkHealth(server.URL); (err == nil) != (status == http.StatusOK) {
			t.Errorf("health check for status %d returned %v", status, err)
		}
	}
}

func TestStaticHandler(t *testing.T) {
	dir := t.TempDir()
	files := map[string]string{
		"index.html":           "<!doctype html>",
		"app.mjs":              "export {};",
		"manifest.webmanifest": "{}",
		"version.txt":          "1.0.0\n",
		".hidden":              "unpublished",
		"assets/image.txt":     "asset",
	}
	for name, body := range files {
		filename := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(filename), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filename, []byte(body), 0644); err != nil {
			t.Fatal(err)
		}
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := root.Close(); err != nil {
			t.Errorf("close test root: %v", err)
		}
	})

	handler := staticHandler(root)
	for _, tc := range []struct {
		name, method, route, mediaType, body string
		status                               int
	}{
		{"index", "GET", "/", "text/html", files["index.html"], 200},
		{"module", "GET", "/app.mjs", "text/javascript", files["app.mjs"], 200},
		{"manifest", "GET", "/manifest.webmanifest", "application/manifest+json", "{}", 200},
		{"version", "GET", "/version.txt", "text/plain", files["version.txt"], 200},
		{"head", "HEAD", "/app.mjs", "text/javascript", "", 200},
		{"missing", "GET", "/missing", "text/plain", "404 page not found\n", 404},
		{"no directory listing", "GET", "/assets/", "text/plain", "404 page not found\n", 404},
		{"no traversal", "GET", "/assets/../index.html", "text/plain", "404 page not found\n", 404},
		{"no hidden files", "GET", "/.hidden", "text/plain", "404 page not found\n", 404},
		{"reject writes", "POST", "/app.mjs", "text/plain", "Method Not Allowed\n", 405},
	} {
		t.Run(tc.name, func(t *testing.T) {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(tc.method, tc.route, nil))
			result := response.Result()
			t.Cleanup(func() {
				if err := result.Body.Close(); err != nil {
					t.Errorf("close response body: %v", err)
				}
			})

			if result.StatusCode != tc.status || response.Body.String() != tc.body {
				t.Fatalf("got status %d, body %q; want %d, %q", result.StatusCode, response.Body.String(), tc.status, tc.body)
			}
			if !strings.HasPrefix(result.Header.Get("Content-Type"), tc.mediaType) {
				t.Errorf("unexpected content type %q", result.Header.Get("Content-Type"))
			}
			if tc.status == http.StatusOK {
				if result.Header.Get("X-Content-Type-Options") != "nosniff" ||
					result.Header.Get("Content-Security-Policy") != "frame-ancestors 'none'" ||
					result.Header.Get("Cache-Control") != "no-cache" {
					t.Errorf("expected MIME, framing and cache headers")
				}
			}
			if tc.status == http.StatusMethodNotAllowed && result.Header.Get("Allow") != "GET, HEAD" {
				t.Error("expected GET and HEAD in Allow header")
			}
		})
	}

	request := httptest.NewRequest(http.MethodGet, "/app.mjs", nil)
	request.Header.Set("If-Modified-Since", "Thu, 01 Jan 2099 00:00:00 GMT")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK || response.Body.String() != files["app.mjs"] ||
		response.Header().Get("Last-Modified") != "" {
		t.Fatalf("a newer cached date must not suppress the deployed asset: got status %d", response.Code)
	}
}
