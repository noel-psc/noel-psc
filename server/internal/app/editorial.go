package app

import (
	"database/sql"
	"encoding/xml"
	"net/http"
	"strings"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

const siteOrigin = "https://noel-psc.cn"

func (a *App) handleWorkspaceCounts(w http.ResponseWriter, r *http.Request) {
	tx, err := a.db.BeginTx(r.Context(), &sql.TxOptions{ReadOnly: true})
	if err != nil {
		httpx.WriteInternalError(w, r, err)
		return
	}
	defer tx.Rollback()
	q := store.New(tx)
	if err := access.RequireOwner(r.Context(), q); err != nil {
		if !access.WriteError(w, r, err) {
			httpx.WriteInternalError(w, r, err)
		}
		return
	}
	pendingMessages, err := q.CountPendingReaderMessages(r.Context())
	if err != nil {
		httpx.WriteInternalError(w, r, err)
		return
	}
	pendingSubmissions, err := q.CountPendingNoteSubmissions(r.Context())
	if err != nil {
		httpx.WriteInternalError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]int64{
		"pendingMessages":    pendingMessages,
		"pendingSubmissions": pendingSubmissions,
	})
}

type rssDocument struct {
	XMLName xml.Name   `xml:"rss"`
	Version string     `xml:"version,attr"`
	Channel rssChannel `xml:"channel"`
}

type rssChannel struct {
	Title       string    `xml:"title"`
	Link        string    `xml:"link"`
	Description string    `xml:"description"`
	Language    string    `xml:"language"`
	Items       []rssItem `xml:"item"`
}

type rssItem struct {
	Title       string `xml:"title"`
	Link        string `xml:"link"`
	GUID        string `xml:"guid"`
	PubDate     string `xml:"pubDate"`
	Author      string `xml:"author,omitempty"`
	Description string `xml:"description"`
}

func (a *App) handleRSS(w http.ResponseWriter, r *http.Request) {
	rows, err := store.New(a.db).ListPublishedNotesForRSS(r.Context())
	if err != nil {
		httpx.WriteInternalError(w, r, err)
		return
	}
	items := make([]rssItem, len(rows))
	for i, row := range rows {
		title := strings.TrimSpace(row.PublishedTitle)
		if title == "" {
			title = firstRunes(strings.TrimSpace(row.Excerpt), 36)
			if title == "" {
				title = time.UnixMilli(row.PublishedAt).UTC().Format("2006-01-02")
			}
		}
		desc := strings.TrimSpace(row.Excerpt)
		if len([]rune(desc)) >= 320 {
			desc += "…"
		}
		link := siteOrigin + "/notes/" + row.Code
		items[i] = rssItem{
			Title:       title,
			Link:        link,
			GUID:        link,
			PubDate:     time.UnixMilli(row.PublishedAt).UTC().Format(time.RFC1123Z),
			Author:      row.PublishedAuthor,
			Description: desc,
		}
	}
	doc := rssDocument{
		Version: "2.0",
		Channel: rssChannel{
			Title:       "Noel · 小记",
			Link:        siteOrigin + "/",
			Description: "Noel 的个人小记与读者投稿",
			Language:    "zh-CN",
			Items:       items,
		},
	}
	payload, err := xml.MarshalIndent(doc, "", "  ")
	if err != nil {
		httpx.WriteInternalError(w, r, err)
		return
	}
	httpx.NewPublicResponse("application/rss+xml; charset=utf-8", append([]byte(xml.Header), payload...)).ServeHTTP(w, r)
}

func (a *App) handleRobots(w http.ResponseWriter, r *http.Request) {
	body := strings.Join([]string{
		"User-agent: *",
		"Allow: /",
		"Disallow: /workspace",
		"Disallow: /api/",
		"Disallow: /tools/draw/",
		"Disallow: /tools/schedule/",
		"Disallow: /tools/gantt/",
		"Sitemap: " + siteOrigin + "/sitemap.xml",
		"",
	}, "\n")
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write([]byte(body))
	}
}

type sitemapURLSet struct {
	XMLName xml.Name     `xml:"urlset"`
	XMLNS   string       `xml:"xmlns,attr"`
	URLs    []sitemapURL `xml:"url"`
}

type sitemapURL struct {
	Loc     string `xml:"loc"`
	LastMod string `xml:"lastmod,omitempty"`
}

func (a *App) handleSitemap(w http.ResponseWriter, r *http.Request) {
	slugs, err := store.New(a.db).ListPublishedNoteSlugs(r.Context())
	if err != nil {
		httpx.WriteInternalError(w, r, err)
		return
	}
	urls := []sitemapURL{
		{Loc: siteOrigin + "/"},
		{Loc: siteOrigin + "/works"},
		{Loc: siteOrigin + "/tools"},
		{Loc: siteOrigin + "/tools/draw"},
		{Loc: siteOrigin + "/tools/schedule"},
		{Loc: siteOrigin + "/tools/gantt"},
		{Loc: siteOrigin + "/guestbook"},
		{Loc: siteOrigin + "/submit"},
	}
	for _, s := range slugs {
		entry := sitemapURL{Loc: siteOrigin + "/notes/" + s.Code}
		if s.PublishedUpdatedAt.Valid {
			entry.LastMod = time.UnixMilli(s.PublishedUpdatedAt.Int64).UTC().Format(time.RFC3339Nano)
		}
		urls = append(urls, entry)
	}
	payload, err := xml.MarshalIndent(sitemapURLSet{
		XMLNS: "http://www.sitemaps.org/schemas/sitemap/0.9",
		URLs:  urls,
	}, "", "  ")
	if err != nil {
		httpx.WriteInternalError(w, r, err)
		return
	}
	httpx.NewPublicResponse("application/xml; charset=utf-8", append([]byte(xml.Header), payload...)).ServeHTTP(w, r)
}

func firstRunes(s string, max int) string {
	for i := range s {
		if max == 0 {
			return s[:i]
		}
		max--
	}
	return s
}
