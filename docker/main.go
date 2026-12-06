package main

import (
	"fmt"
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
		defer func() {
			if err := file.Close(); err != nil {
				log.Printf("close asset %q: %v", name, err)
			}
		}()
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

func checkHealth(url string) error {
	client := http.Client{Timeout: 2 * time.Second}
	response, err := client.Head(url)
	if err != nil {
		return err
	}
	if err := response.Body.Close(); err != nil {
		return err
	}
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("health check returned HTTP %d", response.StatusCode)
	}
	return nil
}

func main() {
	if len(os.Args) == 2 && os.Args[1] == "healthcheck" {
		if err := checkHealth("http://127.0.0.1:8080/version.txt"); err != nil {
			log.Fatal(err)
		}
		return
	}

	root, err := os.OpenRoot("dist")
	if err != nil {
		log.Fatal(err)
	}
	server := &http.Server{
		Addr:              ":8080",
		Handler:           staticHandler(root),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       30 * time.Second,
	}
	err = server.ListenAndServe()
	if closeErr := root.Close(); closeErr != nil {
		log.Printf("close static root: %v", closeErr)
	}
	log.Fatal(err)
}
