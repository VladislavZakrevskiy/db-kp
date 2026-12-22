#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../backend"

module=$(go list -m)
contexts=(iam registry clinical analytics audit)
for ctx in "${contexts[@]}"; do
  deps=$(go list -deps "./internal/$ctx")
  for other in "${contexts[@]}"; do
    [[ $ctx != "$other" ]] || continue
    if grep -Fqx "$module/internal/$other" <<<"$deps" || grep -Fq "$module/internal/$other/" <<<"$deps"; then
      echo "layers: internal/$ctx imports internal/$other" >&2
      exit 1
    fi
  done
done
echo "layers: ok"
