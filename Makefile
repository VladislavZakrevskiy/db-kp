SHELL := /bin/bash
GIT_SHA ?= $(shell git rev-parse HEAD)
export GIT_SHA
GOLANGCI_VERSION ?= v2.12.2
GOLANGCI := .tools/bin/golangci-lint

.PHONY: up build down clean reset check lint frontend-check test
.PHONY: backup rotate-secrets seed-large generate up-bi publish-bi

.env:
	@umask 077; \
	f=$$(mktemp .env.XXXXXX); \
	for key in OWNER_PASSWORD MIS_DB_PASSWORD DEMO_PASSWORD TOKEN_SECRET; do \
		printf '%s=%s\n' "$$key" "$$(openssl rand -hex 32)"; \
	done > "$$f" && mv "$$f" .env

up: .env
	docker compose up -d --wait db
	docker compose exec -T -w /work db bash db/init.sh
	docker compose up -d --build backend frontend
	docker compose ps

build:
	GIT_SHA=$(GIT_SHA) docker compose build

check: lint frontend-check test

$(GOLANGCI):
	@mkdir -p .tools/bin
	GOBIN="$(CURDIR)/.tools/bin" go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@$(GOLANGCI_VERSION)

lint: $(GOLANGCI)
	cd backend && go vet ./...
	cd backend && ../$(GOLANGCI) run ./...

frontend-check:
	cd frontend && \
		npm ci --no-audit --no-fund && \
		npm run lint && \
		npm test -- --run && \
		npm run build

test:
	cd backend && go test ./...

backup: .env
	bash scripts/backup.sh

rotate-secrets: .env
	bash scripts/rotate-secrets.sh

down clean:
	docker compose down --remove-orphans

reset: .env
	@if [ "$${CONFIRM:-}" != "reset" ]; then \
		echo 'reset removes the database volume; run: CONFIRM=reset make reset' >&2; \
		exit 2; \
	fi
	docker compose down -v --remove-orphans

seed-large: .env
	bash scripts/seed-large.sh

generate:
	bash scripts/generate.sh

up-bi: .env
	bash scripts/up-bi.sh

publish-bi: .env
	bash scripts/publish-bi.sh
