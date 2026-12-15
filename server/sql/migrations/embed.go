package migrations

import "embed"

// FS embeds all SQLite goose migrations.
//
//go:embed *.sql
var FS embed.FS
