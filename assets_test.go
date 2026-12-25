package main

import (
	"bytes"
	"io/fs"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// A CDN or browser that keeps an old app.js must never be able to run it against a new page: the page names its
// files by version, so a changed file has a new URL.

func TestPagesLoadVersionedAssets(t *testing.T) {
	e := newTestServer(t)
	login := e.newClient().mustBody("GET", "/login")
	c := e.signedInAdmin()
	index := c.mustBody("GET", "/")
	ver := regexp.MustCompile(`/v/([0-9a-f]{12})/style\.css`).FindStringSubmatch(login)
	if ver == nil {
		t.Fatalf("login page doesn't load a versioned stylesheet:\n%s", login)
	}
	for _, want := range []string{`/v/` + ver[1] + `/login.js`} {
		if !strings.Contains(login, want) {
			t.Errorf("login page lacks %s", want)
		}
	}
	for _, want := range []string{`/v/` + ver[1] + `/style.css`, `/v/` + ver[1] + `/dashboard.css`, `/v/` + ver[1] + `/app.js`} {
		if !strings.Contains(index, want) {
			t.Errorf("app page lacks %s", want)
		}
	}
	if strings.Contains(index, `"/app.js"`) || strings.Contains(index, `"/style.css"`) {
		t.Error("app page still names an unversioned script or stylesheet")
	}

	anon := e.newClient()
	resp, _ := anon.req("GET", "/v/"+ver[1]+"/style.css", nil)
	if resp.StatusCode != 200 || !strings.Contains(resp.Header.Get("Cache-Control"), "immutable") {
		t.Errorf("current stylesheet: %d cc=%q", resp.StatusCode, resp.Header.Get("Cache-Control"))
	}
	if st := anon.do("GET", "/v/"+ver[1]+"/login.js", nil); st != 200 {
		t.Errorf("login.js signed out: %d", st)
	}
	if st := anon.do("GET", "/v/"+ver[1]+"/app.js", nil); st != 303 {
		t.Errorf("app.js signed out = %d, want the same redirect as the unversioned one", st)
	}
	if st := anon.do("GET", "/v/"+ver[1]+"/dashboard.css", nil); st != 303 {
		t.Errorf("private dashboard stylesheet signed out = %d", st)
	}
	resp, _ = c.req("GET", "/v/"+ver[1]+"/dashboard.css", nil)
	if resp.StatusCode != 200 || !strings.Contains(resp.Header.Get("Cache-Control"), "immutable") {
		t.Error("signed-in dashboard stylesheet must use the versioned cache")
	}
	resp, _ = c.req("GET", "/v/"+ver[1]+"/today.js", nil)
	if resp.StatusCode != 200 || !strings.Contains(resp.Header.Get("Content-Type"), "javascript") {
		t.Errorf("module signed in: %d %q", resp.StatusCode, resp.Header.Get("Content-Type"))
	}
	resp, _ = c.req("GET", "/v/000000000000/today.js", nil)
	if resp.StatusCode != 200 || resp.Header.Get("Cache-Control") != "no-store" {
		t.Errorf("a page left open across an upgrade still gets its files, never cached: %d cc=%q", resp.StatusCode, resp.Header.Get("Cache-Control"))
	}
}

func TestServiceWorkerListsVersionedFiles(t *testing.T) {
	e := newTestServer(t)
	_, b := e.newClient().req("GET", "/sw.js", nil)
	sw := string(b)
	ver := regexp.MustCompile(`"/v/([0-9a-f]{12})/app\.js"`).FindStringSubmatch(sw)
	if ver == nil {
		t.Fatalf("sw.js doesn't list the versioned app.js:\n%s", sw[:min(600, len(sw))])
	}
	if !strings.Contains(sw, `"jiggered-app-`+ver[1]+`"`) {
		t.Error("each release should use its own cache")
	}
	if strings.Contains(sw, `"/app.js"`) || strings.Contains(sw, `"/style.css"`) {
		t.Error("sw.js still lists unversioned files")
	}
	if !strings.Contains(sw, `"/v/`+ver[1]+`/dashboard.css"`) {
		t.Error("offline app must retain the dashboard design")
	}
}

func TestEncodedDotDotCannotReachPrivateFilesThroughTheFontsRoute(t *testing.T) {
	e := newTestServer(t)
	anon := e.newClient()
	for _, p := range []string{"/fonts/%2e%2e/admin.js", "/fonts/..%2fapp.js", "/fonts/%2e%2e%2fadmin.js", "/v/x/%2e%2e/admin.js"} {
		resp, body := anon.req("GET", p, nil)
		if resp.StatusCode == 200 || strings.Contains(string(body), "export") {
			t.Errorf("signed-out GET %s = %d: private front-end code was served", p, resp.StatusCode)
		}
	}
}

func TestManifestHasItsOwnMediaType(t *testing.T) {
	e := newTestServer(t)
	if ct := e.newClient().mustHeader("GET", "/manifest.webmanifest", "Content-Type"); !strings.HasPrefix(ct, "application/manifest+json") {
		t.Errorf("manifest served as %q", ct)
	}
}

// A stylesheet the app page links must be named by version (so a CDN in front can't serve an old one against a new
// page) and listed for the service worker (or the app would not open offline). Splitting a stylesheet adds links, and
// forgetting either list would only show up behind a CDN or offline.
func TestEveryStylesheetTheAppPageLinksIsVersionedAndCached(t *testing.T) {
	index, err := fs.ReadFile(webFS, "web/index.html")
	if err != nil {
		t.Fatal(err)
	}
	sw, err := fs.ReadFile(webFS, "web/sw.js")
	if err != nil {
		t.Fatal(err)
	}
	block := regexp.MustCompile(`(?s)const SHELL = \[(.*?)\];`).FindSubmatch(sw)
	if block == nil {
		t.Fatal("no SHELL list in sw.js")
	}
	links := regexp.MustCompile(`<link rel="stylesheet" href="(/[^"]+\.css)"`).FindAllSubmatch(index, -1)
	if len(links) == 0 {
		t.Fatal("index.html links no stylesheets")
	}
	for _, m := range links {
		path := string(m[1])
		if !slices.Contains(versionedFiles, path) {
			t.Errorf("%s is linked by index.html but missing from versionedFiles in main.go", path)
		}
		if !bytes.Contains(block[1], []byte(`"`+path+`"`)) {
			t.Errorf("%s is linked by index.html but missing from SHELL in sw.js", path)
		}
		if _, err := fs.Stat(webFS, "web"+path); err != nil {
			t.Errorf("%s is linked by index.html but does not exist", path)
		}
	}
}

// versionPage rewrites in one pass for speed; it must give exactly the text a plain replace of each file in turn
// gives, on every page that ships and on the edges a page could present.
func TestVersionPageMatchesAReplaceOfEachFile(t *testing.T) {
	web, err := fs.Sub(webFS, "web")
	if err != nil {
		t.Fatal(err)
	}
	st := newStatic(web)
	plain := func(page []byte) []byte {
		for _, f := range versionedFiles {
			page = bytes.ReplaceAll(page, []byte(`"`+f+`"`), []byte(`"/v/`+st.version+f+`"`))
		}
		return page
	}
	pages := [][]byte{nil, []byte(`"`), []byte(`"/`), []byte(`"/app.js`), []byte(`""/app.js"`), []byte(`"/app.js""/style.css"`), []byte(`x"/nope.js"y"/app.js"`)}
	fs.WalkDir(web, ".", func(p string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() && strings.HasSuffix(p, ".html") {
			b, _ := fs.ReadFile(web, p)
			pages = append(pages, b)
		}
		return nil
	})
	for _, page := range pages {
		if got, want := st.versionPage(page), plain(page); !bytes.Equal(got, want) {
			t.Errorf("versionPage(%.60q) differs from a replace of each file:\n got %.200q\nwant %.200q", page, got, want)
		}
	}
}

// The page preloads every module app.js imports, directly or through another, so they arrive in one round trip and
// not one per layer. A module left off is found late again; one that is no longer imported is a wasted download.
// Each must also be named by version, or the browser would fetch it twice under two addresses.
func TestTheAppPagePreloadsExactlyTheModulesItImports(t *testing.T) {
	index, err := fs.ReadFile(webFS, "web/index.html")
	if err != nil {
		t.Fatal(err)
	}
	preloaded := map[string]bool{}
	for _, m := range regexp.MustCompile(`<link rel="modulepreload" href="(/[^"]+)"`).FindAllSubmatch(index, -1) {
		preloaded[string(m[1])] = true
	}
	imports := regexp.MustCompile(`(?m)^(?:import|export)\b[^;]*?"\./([a-z-]+\.js)"`)
	imported := map[string]bool{"/app.js": true}
	for queue := []string{"/app.js"}; len(queue) > 0; queue = queue[1:] {
		src, err := fs.ReadFile(webFS, "web"+queue[0])
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range imports.FindAllSubmatch(src, -1) {
			if name := "/" + string(m[1]); !imported[name] {
				imported[name] = true
				queue = append(queue, name)
			}
		}
	}
	if len(imported) < 20 {
		t.Fatalf("found only %d modules from app.js: has the way they are imported changed?", len(imported))
	}
	for name := range imported {
		if !preloaded[name] {
			t.Errorf("app.js imports %s but index.html does not preload it", name)
		}
		if !slices.Contains(versionedFiles, name) {
			t.Errorf("%s is preloaded by index.html but missing from versionedFiles in main.go", name)
		}
	}
	for name := range preloaded {
		if !imported[name] {
			t.Errorf("index.html preloads %s but nothing app.js loads imports it", name)
		}
	}
}
