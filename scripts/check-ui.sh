#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

SRC=frontend/src
BASELINE=scripts/ui-baseline.txt
STRICT=0 UPDATE=0 SELECTORS=0
for arg in "$@"; do
  case "$arg" in
    --strict) STRICT=1 ;;
    --update) UPDATE=1 ;;
    --selectors) SELECTORS=1 ;;
    *)
      echo "check-ui: неизвестный аргумент $arg" >&2
      echo "usage: bash scripts/check-ui.sh [--update] [--strict] [--selectors]" >&2
      exit 2
      ;;
  esac
done

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

rows() {
  cut -d: -f1 | sort | uniq -c |
    awk -v r="$1" '{printf "%s\t%s\t%s\n", r, $2, $1}'
}

{
  grep -rEo --include='*.css' '#[0-9a-fA-F]{3,8}\b' "$SRC" 2>/dev/null |
    grep -v "^$SRC/shared/ui/tokens/" | rows hex || true
  grep -rEo --include='*.ts' --include='*.tsx' '#[0-9a-fA-F]{3,8}\b' "$SRC" 2>/dev/null |
    grep -v "^$SRC/shared/ui/tokens/" | rows hex-tsx || true
  grep -rEo --include='*.tsx' 'style=\{\{' "$SRC" 2>/dev/null |
    rows inline-style || true
  grep -rEo --include='*.tsx' '<(input|select|textarea|dialog)($|[[:space:]/>])' "$SRC" 2>/dev/null |
    grep -v "^$SRC/shared/ui/controls/Field.tsx:" | rows raw-controls || true
  grep -rEo --include='*.css' --include='*.tsx' --include='*.ts' 'font-weight: *[0-9]+' "$SRC" 2>/dev/null |
    grep -Ev ': *font-weight: *(400|600)$' | rows font-weight || true
  grep -rEo --include='*.css' --include='*.tsx' 'border-radius: *[^;]+' "$SRC" 2>/dev/null |
    grep -Ev ': *(var\(--r-[a-z]+\)|(3|6|8|10|999)px|50%|0)$' | rows radius || true
  grep -rEo --include='*.css' --include='*.tsx' 'var\(--(accent|accent-soft|muted|gold|brand-2)\)' "$SRC" 2>/dev/null |
    rows legacy-token || true
  grep -rEo --include='*.css' '^ *(header|table|small|h[123]|dd|legend)([ ,{:]|$)' "$SRC/app" 2>/dev/null |
    rows selectors || true
} | sort >"$work/current"

total=$(grep -cve '^[[:space:]]*$' "$BASELINE" 2>/dev/null || true)
total=${total:-0}

if [ "$UPDATE" -eq 1 ]; then
  cp "$work/current" "$BASELINE"
  printf 'ui: baseline обновлён (%s строк)\n' "$total"
  exit 0
fi

if [ "$STRICT" -eq 1 ] && [ "$total" -gt 0 ]; then
  printf 'ui: FAIL --strict: baseline содержит %s строк, а должен быть пустым (T20)\n' "$total" >&2
  exit 1
fi

failed=0
warned=0
while IFS=$'\t' read -r rule path count; do
  [ -n "$rule" ] || continue
  if [ "$rule" = selectors ] && [ "$SELECTORS" -eq 0 ]; then
    warned=$((warned + count))
    continue
  fi
  allowed=$(awk -F'\t' -v r="$rule" -v p="$path" '$1 == r && $2 == p {print $3}' "$BASELINE" 2>/dev/null | head -1)
  allowed=${allowed:-0}
  if [ "$count" -gt "$allowed" ]; then
    printf 'ui: FAIL %s %s: %s > baseline %s\n' "$rule" "$path" "$count" "$allowed" >&2
    failed=1
  fi
done <"$work/current"

if [ "$warned" -gt 0 ]; then
  printf 'ui: warn selectors — %s вхождений в app/*.css (--selectors блокирует; DS-T05)\n' "$warned"
fi
if [ "$failed" -ne 0 ]; then
  echo "ui: FAIL" >&2
  exit 1
fi
printf 'ui: ok (baseline: %s строк)\n' "$total"
