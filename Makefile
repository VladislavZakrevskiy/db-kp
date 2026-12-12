SHELL := /bin/bash
GIT_SHA ?= $(shell git rev-parse HEAD)
export GIT_SHA
# The linter is pinned and installed into .tools/bin, so every machine and CI
# runs the same binary. `make lint` installs it on first use.
GOLANGCI_VERSION ?= v2.12.2
GOLANGCI := .tools/bin/golangci-lint
.PHONY: up build check lint layers check-size check-imports check-ui check-contrast check-vendor frontend-check check-bundle test backup verify-backup rotate-secrets down clean reset clean-e2e verify-db verify-indexes verify-api verify-ui verify-restore verify-quality verify-perf generate seed-large up-bi verify-bi publish-bi

.env:
	@umask 077; f=$$(mktemp .env.XXXXXX); for key in OWNER_PASSWORD MIS_DB_PASSWORD DEMO_PASSWORD TOKEN_SECRET; do printf '%s=%s\n' "$$key" "$$(openssl rand -hex 32)"; done > $$f && mv $$f .env

up: .env
	docker compose up -d --wait db
	docker compose exec -T -w /work db bash db/init.sh
	docker compose up -d --build backend frontend
	docker compose ps

build:
	GIT_SHA=$(GIT_SHA) docker compose build

check: .env
	bash scripts/check-all.sh

$(GOLANGCI):
	@mkdir -p .tools/bin
	GOBIN="$(CURDIR)/.tools/bin" go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@$(GOLANGCI_VERSION)

lint: $(GOLANGCI)
	cd backend && go vet ./...
	cd backend && ../$(GOLANGCI) run ./...

layers:
	bash scripts/check-backend-layers.sh

check-ui:
	bash scripts/check-ui.sh

check-contrast:
	node scripts/contrast.mjs

check-vendor:
	bash scripts/check-vendor.sh


frontend-check:
	cd frontend && npm ci --no-audit --no-fund && npm run typecheck && npm run lint && npm test -- --run && npm run build

check-bundle:
	bash scripts/check-bundle.sh

test:
	cd backend && go test ./...

check-size:
	bash scripts/check-file-size.sh 400

check-imports:
	bash scripts/check-imports.sh

backup: .env
	bash scripts/backup.sh

verify-backup: .env
	@test -n "$(FILE)" || { echo "usage: make verify-backup FILE=backups/mis-....dump" >&2; exit 2; }
	@set -eu; \
	work=$$(docker compose exec -T db mktemp -d); \
	trap 'docker compose exec -T db rm -rf -- "$$work"' EXIT; \
	docker compose cp "$(FILE)" "db:$$work/snapshot.dump"; \
	if [ -f "$(basename $(FILE)).json" ]; then \
		docker compose cp "$(basename $(FILE)).json" "db:$$work/snapshot.json"; \
	fi; \
	docker compose exec -T -e DUMP_FILE="$$work/snapshot.dump" -w /work db bash -s < scripts/restore.sh

rotate-secrets: .env
	bash scripts/rotate-secrets.sh

down:
	docker compose down --remove-orphans

clean:
	docker compose down --remove-orphans
	rm -rf tests/e2e/test-results

reset: .env
	@if [ "$${CONFIRM:-}" != "reset" ]; then echo 'reset removes the database volume; run: CONFIRM=reset make reset' >&2; exit 2; fi
	docker compose down -v --remove-orphans

clean-e2e:
	rm -rf tests/e2e/test-results

verify-db verify-indexes verify-api verify-ui verify-restore verify-quality verify-perf: .env
	bash scripts/check.sh $(@:verify-%=%)

seed-large: .env
	bash scripts/seed-large.sh

.PHONY: import-schedule
import-schedule: .env
	docker compose exec -T -w /work db sh -c 'DATABASE_URL="postgresql://mis_app:$$MIS_DB_PASSWORD@localhost/mis" exec bash db/import-schedule.sh'


generate:
	bash scripts/generate.sh

up-bi: .env
	bash scripts/up-bi.sh

verify-bi: .env
	bash scripts/verify-bi.sh

publish-bi: .env
	bash scripts/publish-bi.sh
