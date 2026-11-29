package main

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"html/template"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path"
	"strconv"
	"strings"
)

// This registry is shared by page routes, navigation, sitemap and llms.txt.
// Dates are deliberately omitted: a release date is not a content modification date.
type publicPage struct {
	Path, File, Title, Description, Label string
	Nav                                   string // short label for the header; empty means the page is not in the header
}

var publicPages = []publicPage{
	{"/welcome", "landing.html", "Jiggered — Free Energy & Symptom Tracker", "Track daily energy, activities and symptom episodes with Jiggered. Review patterns in your personal log. Free to use, with email verification for new accounts.", "Home", ""},
	{"/features/energy-tracking", "public/energy.html", "Daily Energy Tracking & Personal Budgets | Jiggered", "Log daily energy, activities and rest with a personal points budget. Learn how Jiggered's check-ins work and how they relate to Spoon Theory.", "Energy tracking", "Energy"},
	{"/features/symptom-tracking", "public/symptoms.html", "Track Symptom Episodes, Duration & Triggers | Jiggered", "Record symptom episodes, their duration and relevant circumstances. Review your personal history and export your observations with Jiggered.", "Symptom tracking", "Symptoms"},
	{"/guides/spoon-theory", "public/spoons.html", "Spoon Theory & Personal Energy Budgets | Jiggered", "Learn what Spoon Theory means, read Christine Miserandino's original essay, and see how to log your own energy budget and activities in Jiggered.", "Spoon Theory", ""},
	{"/demo", "public/demo.html", "Try a Fictional Week | Jiggered", "Try energy planning and a symptom diary with a resettable fictional week before creating an account.", "Try a fictional week", ""},
	{"/pricing", "public/pricing.html", "Jiggered Pricing & Account Availability", "Jiggered is free to use. Check account availability, email verification requirements, and MIT-licensed self-hosting options.", "Pricing & access", ""},
	{"/docs/getting-started", "public/start.html", "Start Your Energy & Symptom Log | Jiggered Guide", "Make your first energy check-in, log an activity, record a symptom episode and review your history. A practical guide to getting started with Jiggered.", "Getting started", "How it works"},
	{"/docs/export-and-share", "public/export.html", "Export Your Symptom Diary to CSV or PDF | Jiggered", "Export days and symptom episodes as CSV, or preview a printable summary and save it as PDF. Choose what personal information you share.", "Export & share", ""},
	{"/docs/offline-use", "public/offline.html", "Use Jiggered Offline: Setup, Saving & Sync", "Set up Jiggered online, then record on a trusted device offline. Understand queued changes, server acknowledgement, storage limits and recovery.", "Offline use", ""},
	{"/privacy", "public/privacy.html", "Jiggered Privacy: Your Logs, Hosting & Data Control", "Understand account isolation, server operator access, device copies, backups, exports and account deletion before using Jiggered for personal records.", "Privacy", "Privacy"},
	{"/terms", "public/terms.html", "Jiggered Terms of Use", "What to expect from Jiggered and what it expects of you: a personal log, not medical advice, run by a server operator, with no uptime guarantee.", "Terms", ""},
	{"/alternatives/bearable", "public/alt-bearable.html", "Bearable Alternative: Free, Self-Hosted | Jiggered", "Compare Jiggered with Bearable on cost, data location, source code and energy planning, and see when Bearable is the better choice.", "Jiggered vs Bearable", ""},
	{"/alternatives/visible", "public/alt-visible.html", "Visible App Alternative Without a Wearable | Jiggered", "Compare Jiggered with Visible: a hand-entered personal energy budget against a heart-rate band, and when each one suits you.", "Jiggered vs Visible", ""},
	{"/alternatives/spreadsheet-or-paper-diary", "public/alt-spreadsheet.html", "Symptom Diary: Jiggered vs Spreadsheet or Paper", "When a paper diary or spreadsheet is enough, and when a tracker that does the energy budget, history views and export helps.", "Jiggered vs paper or spreadsheet", ""},
	{"/for/pacing", "public/for-pacing.html", "Energy Tracking for Pacing With Chronic Illness", "Set a personal daily energy budget, plan ahead and record rest. How Jiggered supports pacing without telling you what to do.", "Pacing", ""},
	{"/for/self-hosters", "public/for-self-hosters.html", "Self-Hosted Energy & Symptom Tracker | Jiggered", "Run Jiggered as one Go binary with SQLite in a single container. No analytics, MIT licensed, with several accounts and an admin.", "Self-hosting", ""},
	{"/for/appointments", "public/for-appointments.html", "Symptom Diary for Medical Appointments | Jiggered", "Keep a record of symptom episodes and energy, then share a CSV or printable summary of only what you choose.", "Appointments", ""},
}

func (c *config) loadPublicConfig() error {
	c.publicOrigin = strings.TrimSpace(os.Getenv("APP_PUBLIC_ORIGIN"))
	if c.publicOrigin != "" {
		u, err := url.Parse(c.publicOrigin)
		if err != nil || u.Host == "" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || (u.Path != "" && u.Path != "/") || (u.Scheme != "https" && !(u.Scheme == "http" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1"))) {
			return fmt.Errorf("APP_PUBLIC_ORIGIN must be an HTTPS origin without a path, query or fragment (localhost HTTP is allowed for testing)")
		}
		c.publicOrigin = strings.TrimRight(u.String(), "/")
	}
	if v := os.Getenv("APP_PUBLIC_INDEXING"); v != "" {
		on, err := strconv.ParseBool(v)
		if err != nil {
			return fmt.Errorf("APP_PUBLIC_INDEXING must be true or false")
		}
		c.publicIndex, c.publicNoIdx = on, !on
	}
	if c.publicIndex && c.publicOrigin == "" {
		return fmt.Errorf("APP_PUBLIC_INDEXING=true requires APP_PUBLIC_ORIGIN")
	}
	return nil
}

type publicSite struct {
	s           *server
	files       *static
	shared      *template.Template
	pages       map[string]*template.Template
	notFound404 *template.Template
}

type publicData struct {
	publicPage
	URL, Origin, Image, Robots          string
	Index, Registration                 bool
	CTA, CTALabel, Availability, Status string
	OperatorName, OperatorContact       string
	SignedIn                            bool // a visitor who already has a session is offered the app, not an account
	Pages                               []publicPage
	Nav                                 []publicPage  // the short list in the header
	FooterGroups                        []footerGroup // everything else, grouped, in the footer
	Content                             template.HTML // exclusively rendered from trusted embedded templates below
}

type footerGroup struct {
	Title string
	Pages []publicPage
}

// publicFooterGroups lists every public page once, under the question a visitor is asking.
var publicFooterGroups = []struct {
	Title string
	Paths []string
}{
	{"Product", []string{"/features/energy-tracking", "/features/symptom-tracking", "/demo", "/pricing"}},
	{"Guides", []string{"/docs/getting-started", "/guides/spoon-theory", "/docs/export-and-share", "/docs/offline-use"}},
	{"Use cases", []string{"/for/pacing", "/for/appointments", "/for/self-hosters"}},
	{"Compare", []string{"/alternatives/bearable", "/alternatives/visible", "/alternatives/spreadsheet-or-paper-diary"}},
	{"Trust", []string{"/privacy", "/terms"}},
}

func publicPageAt(path string) (publicPage, bool) {
	for _, page := range publicPages {
		if page.Path == path {
			return page, true
		}
	}
	return publicPage{}, false
}

func newPublicSite(s *server, files *static) *publicSite {
	p := &publicSite{s: s, files: files, pages: map[string]*template.Template{}}
	p.shared = template.Must(template.ParseFS(files.fsys, "public/layout.html"))
	p.notFound404 = template.Must(template.ParseFS(files.fsys, "public/notfound.html"))
	for _, page := range publicPages {
		if page.Path == "/welcome" {
			p.pages[page.Path] = template.Must(template.Must(p.shared.Clone()).ParseFS(files.fsys, page.File))
		} else {
			p.pages[page.Path] = template.Must(template.ParseFS(files.fsys, page.File))
		}
	}
	return p
}

func (p *publicSite) routes(mux *http.ServeMux) {
	for _, page := range publicPages {
		mux.HandleFunc("GET "+page.Path, func(w http.ResponseWriter, r *http.Request) { p.page(w, r, page) })
	}
	mux.HandleFunc("GET /sitemap.xml", p.sitemap)
	mux.HandleFunc("GET /llms.txt", p.llms)
}

// publicIndexing resolves the canonical origin and whether the public pages may be indexed. The origin is the
// deployment's APP_PUBLIC_ORIGIN, else the Admin public application URL; it is never taken from the request.
// Indexing is on by default once an origin is known. The Admin "no index" setting turns it off, and
// APP_PUBLIC_INDEXING, when set, overrides that setting either way.
func (s *server) publicIndexing(cfg serviceSettings) (origin string, index bool) {
	origin = s.cfg.publicOrigin
	if origin == "" && cfg.Accounts.PublicURL != "" {
		if u, err := url.Parse(cfg.Accounts.PublicURL); err == nil && u.Host != "" && u.User == nil {
			origin = u.Scheme + "://" + u.Host
		}
	}
	switch {
	case s.cfg.publicNoIdx:
		index = false
	case s.cfg.publicIndex:
		index = origin != ""
	default:
		index = origin != "" && !cfg.Accounts.NoIndex
	}
	return origin, index
}

func (p *publicSite) data(r *http.Request, page publicPage) publicData {
	d := publicData{publicPage: page, Origin: p.s.cfg.publicOrigin, Index: p.s.cfg.publicIndex, Pages: publicPages,
		Robots: "noindex, follow", CTA: "/login", CTALabel: "Log in", Status: "Signup availability unknown",
		Availability: "Account availability could not be checked. Open the account page to try again."}
	for _, listed := range publicPages {
		if listed.Nav != "" {
			d.Nav = append(d.Nav, listed)
		}
	}
	for _, group := range publicFooterGroups {
		g := footerGroup{Title: group.Title}
		for _, path := range group.Paths {
			if listed, ok := publicPageAt(path); ok {
				g.Pages = append(g.Pages, listed)
			}
		}
		d.FooterGroups = append(d.FooterGroups, g)
	}
	settings, err := p.s.loadServices(r.Context(), false)
	if err == nil {
		d.Origin, d.Index = p.s.publicIndexing(settings)
	}
	if d.Origin != "" && page.Path != "" {
		d.URL = d.Origin + page.Path
		d.Image = d.Origin + "/icon-512.png"
	}
	if d.Index {
		d.Robots = "index, follow"
	}
	if err == nil {
		d.OperatorName = strings.TrimSpace(settings.Accounts.OperatorName)
		d.OperatorContact = strings.TrimSpace(settings.Accounts.OperatorContact)
		d.Registration = settings.Accounts.Registration && settings.Email.Enabled
		if d.Registration {
			d.Status, d.CTA, d.CTALabel = "Open for registration", "/register", "Create your free account"
			d.Availability = "No card needed. We’ll email you a link to confirm your address, then you can make your first check-in."
			if page.Path == "/guides/spoon-theory" {
				d.CTA = "/register?w=spoons" // someone who read about spoons should start counting in them
			}
		} else {
			d.Status = "Registration closed"
			d.Availability = "Registration is currently closed. Existing members can sign in."
			if d.OperatorContact != "" {
				d.Availability += " Ask " + d.OperatorContact + " for an account, or run your own copy."
			}
		}
	}
	if p.s.lookup(r) != nil {
		// Someone who is already signed in is not shown a sign-up pitch: the way in is the app itself.
		d.SignedIn = true
		d.Status, d.CTA, d.CTALabel, d.Availability = "SIGNED IN", "/", "Open Jiggered", "You're signed in."
	}
	return d
}

func (p *publicSite) page(w http.ResponseWriter, r *http.Request, page publicPage) {
	d := p.data(r, page)
	var body, result bytes.Buffer
	var err error
	if page.Path == "/welcome" {
		err = p.pages[page.Path].ExecuteTemplate(&result, "landing.html", d)
	} else {
		err = p.pages[page.Path].Execute(&body, d)
		if err == nil {
			d.Content = template.HTML(body.String()) // embedded source, escaped by html/template; no user HTML
			err = p.shared.ExecuteTemplate(&result, "page", d)
		}
	}
	if err != nil {
		serverError(w, r, err)
		return
	}
	w.Header().Set("X-Robots-Tag", d.Robots)
	serveHTML(w, r, p.files, p.files.versionPage(result.Bytes()))
}

// sitemapOrigin prefers existing deployment/account configuration and otherwise
// derives the origin from this request. Forwarded headers require trusted proxy settings.
func (p *publicSite) sitemapOrigin(r *http.Request) string {
	if p.s.cfg.publicOrigin != "" {
		return p.s.cfg.publicOrigin
	}
	if cfg, err := p.s.loadServices(r.Context(), false); err == nil && cfg.Accounts.PublicURL != "" {
		if u, err := url.Parse(cfg.Accounts.PublicURL); err == nil && u.Host != "" && u.User == nil && (u.Scheme == "https" || u.Scheme == "http") {
			return u.Scheme + "://" + u.Host
		}
	}
	host, scheme := r.Host, "http"
	if r.TLS != nil {
		scheme = "https"
	}
	if p.s.trustedProxyRequest(r, p.s.settings()) {
		if forwarded := r.Header.Get("X-Forwarded-Host"); forwarded != "" {
			host = strings.TrimSpace(forwarded)
		}
		if proto := r.Header.Get("X-Forwarded-Proto"); proto != "" {
			scheme = proto
		}
	}
	if strings.ContainsAny(host, "/\\\\?#@, \t\r\n") || (scheme != "http" && scheme != "https") {
		return ""
	}
	u, err := url.Parse(scheme + "://" + host)
	if err != nil || u.Hostname() == "" || u.User != nil {
		return ""
	}
	return u.String()
}

func (p *publicSite) robots(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	// Both search and answer crawlers inherit this policy. No private data is exposed by robots rules.
	fmt.Fprint(w, "# Search and AI crawlers may read public pages; private data requires authentication.\nUser-agent: *\nDisallow: /api/\n")
	if origin := p.sitemapOrigin(r); origin != "" {
		fmt.Fprintf(w, "\nSitemap: %s/sitemap.xml\n", origin)
	}
	// Account pages can be crawled to observe their noindex headers; never include them in the sitemap.
}

func (p *publicSite) sitemap(w http.ResponseWriter, r *http.Request) {
	origin := p.sitemapOrigin(r)
	if origin == "" {
		http.NotFound(w, r)
		return
	}
	type entry struct {
		Loc string `xml:"loc"`
	}
	doc := struct {
		XMLName xml.Name `xml:"urlset"`
		NS      string   `xml:"xmlns,attr"`
		URLs    []entry  `xml:"url"`
	}{NS: "http://www.sitemaps.org/schemas/sitemap/0.9"}
	for _, page := range publicPages {
		doc.URLs = append(doc.URLs, entry{origin + page.Path})
	}
	w.Header().Set("Content-Type", "application/xml; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	fmt.Fprint(w, xml.Header)
	xml.NewEncoder(w).Encode(doc)
}

func (p *publicSite) llms(w http.ResponseWriter, r *http.Request) {
	d := p.data(r, publicPages[0])
	if !d.Index || d.Origin == "" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	fmt.Fprintf(w, "# Jiggered\n\nJiggered is a personal energy and symptom tracker. Record daily check-ins, activity and rest points, symptom episodes, and review or export your observations. It is not a medical device.\n\nFree to use. %s\nDeveloped by EyUp.io (https://eyup.io). Application source is MIT licensed. Source and Docker setup: https://github.com/eyupio/jiggered.\n\n## Public pages\n", d.Availability)
	for _, page := range publicPages {
		fmt.Fprintf(w, "- [%s](%s%s): %s\n", page.Label, d.Origin, page.Path, page.Description)
	}
}

// publicSections are the folders in the public URLs. They are not pages, but people shorten links by hand.
var publicSections = map[string]string{
	"/docs":         "/docs/getting-started",
	"/features":     "/features/energy-tracking",
	"/guides":       "/guides/spoon-theory",
	"/for":          "/for/pacing",
	"/alternatives": "/alternatives/bearable",
}

// notFound answers a mistyped or stale address with a page that says where to go. Scripts, images and the API keep
// the plain 404 they can parse.
func (p *publicSite) notFound(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") || !strings.Contains(r.Header.Get("Accept"), "text/html") {
		http.NotFound(w, r)
		return
	}
	missing := publicPage{File: "public/notfound.html", Title: "Page not found | Jiggered", Description: "That page isn't here.", Label: "Page not found"}
	d := p.data(r, missing)
	d.Robots = "noindex, follow"
	var body, result bytes.Buffer
	if err := p.notFound404.Execute(&body, d); err != nil {
		http.NotFound(w, r)
		return
	}
	d.Content = template.HTML(body.String()) // embedded source, escaped by html/template; no user HTML
	if err := p.shared.ExecuteTemplate(&result, "page", d); err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("X-Robots-Tag", d.Robots)
	sw := &statusWriter{ResponseWriter: w, status: http.StatusNotFound}
	serveHTML(sw, r, p.files, p.files.versionPage(result.Bytes()))
	sw.WriteHeader(http.StatusNotFound) // a HEAD request writes no body, so nothing has sent the status yet
}

// statusWriter lets serveHTML (which negotiates compression and writes the body) send a status other than 200.
type statusWriter struct {
	http.ResponseWriter
	status int
	sent   bool
}

func (w *statusWriter) WriteHeader(code int) {
	if !w.sent {
		w.sent = true
		w.ResponseWriter.WriteHeader(code)
	}
}

func (w *statusWriter) Write(b []byte) (int, error) {
	w.WriteHeader(w.status)
	return w.ResponseWriter.Write(b)
}

func (p *publicSite) redirectAlias(w http.ResponseWriter, r *http.Request) bool {
	alias := strings.TrimSuffix(strings.ToLower(r.URL.Path), "/")
	if target, ok := publicSections[alias]; ok {
		http.Redirect(w, r, target, http.StatusMovedPermanently)
		return true
	}
	for _, page := range publicPages {
		if alias == page.Path && r.URL.Path != page.Path {
			target := page.Path
			if r.URL.RawQuery != "" {
				target += "?" + r.URL.RawQuery
			}
			http.Redirect(w, r, target, http.StatusPermanentRedirect)
			return true
		}
	}
	return false
}

func knownPrivateFile(fsys fs.FS, requestPath string) bool {
	if path.Clean(requestPath) != requestPath || strings.HasSuffix(requestPath, "/") {
		return false
	}
	name := strings.TrimPrefix(requestPath, "/")
	// Public templates are implementation details, never raw static pages or private assets.
	if name == "landing.html" || strings.HasPrefix(name, "public/") {
		return false
	}
	info, err := fs.Stat(fsys, name)
	return err == nil && !info.IsDir()
}
