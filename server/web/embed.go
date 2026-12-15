package web

import "embed"

// DistFS embeds the built SPA static assets.
//
//go:embed all:dist
var DistFS embed.FS
