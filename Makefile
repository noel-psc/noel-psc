.PHONY: generate check build test-e2e dev-server dev-web

generate:
	cd server && go generate ./...
	cd web && pnpm run generate:api

check:
	cd web && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run build
	cd server && go vet ./... && go test -race -count=1 ./...

build:
	cd web && pnpm run build
	cd server && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o ../bin/noel-psc ./cmd/noel-psc

test-e2e: build
	rm -rf /tmp/noel-psc-e2e-data && mkdir -p /tmp/noel-psc-e2e-data
	cp bin/noel-psc /tmp/noel-psc-e2e
	cd web && pnpm run test:e2e
	rm -rf /tmp/noel-psc-e2e /tmp/noel-psc-e2e-data

dev-server:
	cd server && go run ./cmd/noel-psc

dev-web:
	cd web && pnpm run dev
