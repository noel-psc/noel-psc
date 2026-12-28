package db

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"path/filepath"

	"github.com/pressly/goose/v3"
	_ "modernc.org/sqlite"

	migrations "github.com/noel-psc/noel-psc/server/sql/migrations"
)

// Open initializes SQLite with DSN-level WAL/foreign-key pragmas and runs embedded goose migrations.
// Pass ":memory:" for dataDir to open an isolated in-memory database for tests.
func Open(ctx context.Context, dataDir string) (*sql.DB, error) {
	isMemory := dataDir == ":memory:"
	query := url.Values{}
	query.Add("_pragma", "foreign_keys(1)")
	query.Add("_pragma", "busy_timeout(5000)")
	query.Add("_pragma", "synchronous(NORMAL)")
	query.Add("_pragma", "temp_store(MEMORY)")

	var dsn string
	if isMemory {
		dsn = "file::memory:?" + query.Encode()
	} else {
		if err := os.MkdirAll(dataDir, 0o750); err != nil {
			return nil, fmt.Errorf("create data dir: %w", err)
		}
		dbPath := filepath.Join(dataDir, "noel-psc.sqlite3")
		query.Add("_pragma", "journal_mode(WAL)")
		u := url.URL{Scheme: "file", Path: filepath.ToSlash(dbPath), RawQuery: query.Encode()}
		dsn = u.String()
	}

	sqlDB, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}

	// Single writer/connection keeps SQLite writes serialized and deterministic.
	sqlDB.SetMaxOpenConns(1)
	sqlDB.SetMaxIdleConns(1)

	if err := verifyPragmas(ctx, sqlDB); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}

	if err := migrate(sqlDB); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}

	return sqlDB, nil
}

func verifyPragmas(ctx context.Context, sqlDB *sql.DB) error {
	var fk int
	if err := sqlDB.QueryRowContext(ctx, "PRAGMA foreign_keys;").Scan(&fk); err != nil {
		return fmt.Errorf("check foreign_keys pragma: %w", err)
	}
	if fk != 1 {
		return fmt.Errorf("expected foreign_keys=1, got %d", fk)
	}
	return nil
}

func migrate(sqlDB *sql.DB) error {
	provider, err := goose.NewProvider(goose.DialectSQLite3, sqlDB, migrations.FS)
	if err != nil {
		return fmt.Errorf("create goose provider: %w", err)
	}
	if _, err := provider.Up(context.Background()); err != nil {
		return fmt.Errorf("run migrations: %w", err)
	}
	return nil
}
