package db

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestOpenDiskWALAndPragmas(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "sqlite-data")
	sqlDB, err := Open(context.Background(), dir)
	if err != nil {
		t.Fatalf("Open disk db: %v", err)
	}
	defer func() { _ = sqlDB.Close() }()

	info, err := os.Stat(dir)
	if err != nil {
		t.Fatalf("stat data dir: %v", err)
	}
	if perm := info.Mode().Perm(); perm != 0o750 {
		t.Fatalf("expected dir perm 0750, got %o", perm)
	}

	var journalMode string
	if err := sqlDB.QueryRow("PRAGMA journal_mode;").Scan(&journalMode); err != nil {
		t.Fatalf("query journal_mode: %v", err)
	}
	if journalMode != "wal" {
		t.Fatalf("expected wal journal_mode, got %q", journalMode)
	}

	var fk int
	if err := sqlDB.QueryRow("PRAGMA foreign_keys;").Scan(&fk); err != nil {
		t.Fatalf("query foreign_keys: %v", err)
	}
	if fk != 1 {
		t.Fatalf("expected foreign_keys=1, got %d", fk)
	}

	var timeout int
	if err := sqlDB.QueryRow("PRAGMA busy_timeout;").Scan(&timeout); err != nil {
		t.Fatalf("query busy_timeout: %v", err)
	}
	if timeout != 5000 {
		t.Fatalf("expected busy_timeout=5000, got %d", timeout)
	}
}

func TestOpenMemory(t *testing.T) {
	sqlDB, err := Open(context.Background(), ":memory:")
	if err != nil {
		t.Fatalf("Open memory db: %v", err)
	}
	defer func() { _ = sqlDB.Close() }()

	var fk int
	if err := sqlDB.QueryRow("PRAGMA foreign_keys;").Scan(&fk); err != nil {
		t.Fatalf("query foreign_keys: %v", err)
	}
	if fk != 1 {
		t.Fatalf("expected foreign_keys=1, got %d", fk)
	}
}
