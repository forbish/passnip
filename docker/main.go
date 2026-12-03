package main

import (
	"io/fs"
	"log"
	"net/http"
	"os"
	"path"
	"strings"
	"time"
)

func staticHandler(root *os.Root) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		headers := w.Header()
		headers.Set("X-Content-Type-Options", "nosniff")
		headers.Set("Referrer-Policy", "no-referrer")
		// The static HTML's meta policy covers resource loading.
		headers.Set("Content-Security-Policy", "frame-ancestors 'none'")

		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			headers.Set("Allow", "GET, HEAD")
			http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
			return
		}

		name := strings.TrimPrefix(r.URL.Path, "/")
		if name == "" {
			name = "index.html"
		}
		if !fs.ValidPath(name) || strings.Contains("/"+name, "/.") {
			http.NotFound(w, r)
			return
		}

		file, err := root.Open(name)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer file.Close()
		info, err := file.Stat()
		if err != nil || !info.Mode().IsRegular() {
			http.NotFound(w, r)
			return
		}

		// Asset filenames are stable between releases, so clients revalidate.
		headers.Set("Cache-Control", "no-cache")
		switch path.Ext(name) {
		case ".mjs":
			headers.Set("Content-Type", "text/javascript; charset=utf-8")
		case ".webmanifest":
			headers.Set("Content-Type", "application/manifest+json")
		}
		// Filenames are stable, so an earlier timestamp after a rollback must
		// never cause a newer cached asset to be reused.
		http.ServeContent(w, r, name, time.Time{}, file)
	})
}

func main() {
	root, err := os.OpenRoot("dist")
	if err != nil {
		log.Fatal(err)
	}
	defer root.Close()

	server := &http.Server{
		Addr:              ":8080",
		Handler:           staticHandler(root),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       30 * time.Second,
	}
	log.Fatal(server.ListenAndServe())
}
