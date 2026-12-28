package app

import (
	"bytes"
	"database/sql"
	_ "embed"
	"errors"
	"html/template"
	"net/http"
	"strings"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/notes"
)

const htmlType = "text/html; charset=utf-8"

//go:embed reading.html
var readingTemplate string

type readingShell struct {
	journal *notes.Handler
	view    *template.Template
}

// Parse only trusted build output. Reader content is supplied at execution time.
func newReadingShell(index []byte, journal *notes.Handler) (readingShell, error) {
	start, rest, titleOK := strings.Cut(string(index), "<title>Noel</title>")
	between, end, rootOK := strings.Cut(rest, `<div id="root"></div>`)
	if !titleOK || !rootOK {
		return readingShell{}, errors.New("index.html is missing the journal title or root mount point")
	}
	zone, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		return readingShell{}, err
	}
	shell := start + `{{template "head" .}}` + between + `<div id="root">{{template "reading" .}}</div>` + end
	view, err := template.New("index").Funcs(template.FuncMap{
		"timestamp": func(t time.Time) string { return t.Format(time.RFC3339Nano) },
		"date":      func(t time.Time) string { return t.In(zone).Format("2006年1月2日") },
		"year":      func(t time.Time) int { return t.In(zone).Year() },
		"last":      func(n int) int { return n - 1 },
	}).Parse(readingTemplate + shell)
	if err != nil {
		return readingShell{}, err
	}
	return readingShell{journal, view}, nil
}

type readingPage struct {
	Feed                          *notes.Feed
	Note                          *notes.Publication
	Title, Description, Canonical string
}

// Only the same public DTOs served by the JSON routes may be embedded here.
// html/template serializes them in the application/json script context.
func (p readingPage) Initial() any {
	if p.Feed != nil {
		return p.Feed
	}
	return p.Note
}

func (s readingShell) load(r *http.Request, code string) (readingPage, error) {
	if code == "" {
		feed, err := s.journal.ReadFeed(r.Context())
		return readingPage{
			Feed: &feed, Note: feed.Featured, Title: "小记", Canonical: siteOrigin + "/",
			Description: "Noel 的随笔、作品和日常工具。",
		}, err
	}
	p, err := s.journal.ReadPublication(r.Context(), code)
	if err != nil {
		return readingPage{}, err
	}
	title := strings.TrimSpace(p.Title)
	if title == "" {
		title = firstRunes(strings.TrimSpace(p.Body), 40)
	}
	if title == "" {
		title = "小记"
	}
	return readingPage{
		Note: p, Title: title, Canonical: siteOrigin + "/notes/" + p.Code,
		Description: strings.Join(strings.Fields(firstRunes(p.Body, 140)), " "),
	}, nil
}

func (s readingShell) serve(w http.ResponseWriter, r *http.Request, code string) {
	page, err := s.load(r, code)
	missing := errors.Is(err, sql.ErrNoRows)
	if missing {
		page.Title = "找不到这篇小记"
	} else if err != nil {
		httpx.WriteInternalError(w, r, err)
		return
	}
	var buf bytes.Buffer
	if err := s.view.Execute(&buf, page); err != nil {
		httpx.WriteInternalError(w, r, err)
		return
	}
	if missing {
		w.Header().Set("Content-Type", htmlType)
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusNotFound)
		if r.Method != http.MethodHead {
			_, _ = w.Write(buf.Bytes())
		}
		return
	}
	httpx.NewPublicResponse(htmlType, buf.Bytes()).ServeHTTP(w, r)
}
