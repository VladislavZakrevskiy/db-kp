#!/usr/bin/env bash
set -euo pipefail

limit="${1:-400}"
failed=0

while IFS= read -r file; do
  lines=$(wc -l <"$file" | tr -d ' ')
  if [ "$lines" -gt "$limit" ]; then
    printf '%s: %s lines (limit %s)\n' "$file" "$lines" "$limit"
    failed=1
  fi
done < <(
  find backend frontend/src -type f \
    \( -name '*.go' -o -name '*.ts' -o -name '*.tsx' -o -name '*.css' \) \
    ! -path '*/gen/*' \
    ! -name 'schema.ts' \
    ! -name '*_test.go' \
    ! -name '*.spec.ts' \
    ! -name '*.spec.tsx' \
    ! -name '*.test.ts' \
    ! -name '*.test.tsx'
)

if [ "$failed" -eq 0 ]; then
  echo "file size: ok (limit ${limit})"
fi
exit "$failed"
