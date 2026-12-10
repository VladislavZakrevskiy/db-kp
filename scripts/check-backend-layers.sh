#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

readonly MODULE=github.com/VladislavZakrevskiy/db-kp/backend
readonly CONTEXTS=(iam registry clinical analytics audit)
readonly DOMAIN_WORDS=(patient appointment encounter record referral prescription)
readonly PLATFORM=backend/internal/platform

failed=0
report() {
  printf '%s\n' "$1" >&2
  failed=1
}

ctx_of_import() {
  local path=$1 ctx
  for ctx in "${CONTEXTS[@]}"; do
    case $path in
      "$MODULE/internal/$ctx" | "$MODULE/internal/$ctx"/*) printf '%s' "$ctx"; return 0 ;;
    esac
  done
}

foreign_ctx() {
  local own=$1 other
  other=$(ctx_of_import "$2")
  if [[ -n $other && $other != "$own" ]]; then
    printf '%s' "$other"
  fi
}

domain_word() {
  local low word re
  low=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')
  for word in "${DOMAIN_WORDS[@]}"; do
    re="(^|[^a-z0-9_])$word([^a-z0-9_]|\$)"
    if [[ $low =~ $re ]]; then
      printf '%s' "$word"
      return 0
    fi
  done
}

rule_platform_words() {
  local file line number word
  [[ -d $PLATFORM ]] || { report "layers: $PLATFORM is missing"; return; }
  while IFS= read -r file; do
    number=0
    while IFS= read -r line || [[ -n $line ]]; do
      number=$((number + 1))
      word=$(domain_word "$line")
      [[ -z $word ]] || report "layers: $file:$number: domain word '$word' in platform"
    done <"$file"
  done < <(find "$PLATFORM" -name '*.go' ! -name '*_test.go' -type f | sort)
}

rule_context_isolation() {
  local ctx dep other deps
  for ctx in "${CONTEXTS[@]}"; do
    if [[ ! -d backend/internal/$ctx ]]; then
      printf 'layers: %s: skip (package does not exist yet)\n' "$ctx"
      continue
    fi
    command -v go >/dev/null 2>&1 || { report "layers: go is required to inspect internal/$ctx"; continue; }
    if ! deps=$(cd backend && go list -deps "./internal/$ctx" 2>&1); then
      report "layers: go list ./internal/$ctx failed: $deps"
      continue
    fi
    while IFS= read -r dep; do
      other=$(foreign_ctx "$ctx" "$dep")
      [[ -z $other ]] || report "layers: internal/$ctx imports sibling context internal/$other"
    done <<<"$deps"
  done
}

rule_queries_owner() {
  local file importers
  if [[ ! -d backend/internal/registry ]]; then
    printf 'layers: queries: skip (internal/registry does not exist yet)\n'
    return
  fi
  importers=$(grep -rl --include='*.go' "$MODULE/queries" backend | sort || true)
  while IFS= read -r file; do
    [[ -n $file ]] || continue
    case $file in
      backend/internal/registry/*) ;;
      *) report "layers: $file imports backend/queries outside internal/registry" ;;
    esac
  done <<<"$importers"
}

self_test() {
  local bad=0 got
  check() {
    if [[ $3 == "$2" ]]; then
      printf 'self-test: %s — ok\n' "$1"
    else
      printf 'self-test: %s — expected [%s], got [%s]\n' "$1" "$2" "$3" >&2
      bad=1
    fi
  }

  check "allowed import" "" "$(foreign_ctx registry "$MODULE/internal/platform/tx")"
  check "forbidden neighbour" "clinical" "$(foreign_ctx registry "$MODULE/internal/clinical")"
  got=$(domain_word '// the patient card is opened by a doctor')
  [[ $(domain_word '// records a rejected access attempt') == "" ]] || got="$got,whole-word"
  check "domain word in platform" "patient" "$got"

  if [[ $bad -ne 0 ]]; then
    echo "self-test: failed" >&2
    return 1
  fi
  echo "self-test: ok"
}
case ${1:-} in
  --self-test)
    self_test
    exit $?
    ;;
  "")
    ;;
  *)
    echo "usage: $0 [--self-test]" >&2
    exit 2
    ;;
esac

rule_platform_words
rule_context_isolation
rule_queries_owner

if [[ $failed -ne 0 ]]; then
  echo "layers: failed" >&2
  exit 1
fi
echo "layers: ok"
