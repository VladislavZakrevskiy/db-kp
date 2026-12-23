#!/usr/bin/env bash

set -euo pipefail

cd "$(dirname "$0")/.."

export GOBIN="$PWD/.tools/bin"
export PATH="$GOBIN:$PATH"
mkdir -p "$GOBIN" backend/gen openapi frontend/src/shared/api

go install google.golang.org/protobuf/cmd/protoc-gen-go@v1.36.10
go install google.golang.org/grpc/cmd/protoc-gen-go-grpc@v1.5.1

for generator in protoc-gen-grpc-gateway protoc-gen-openapiv2; do
  go install "github.com/grpc-ecosystem/grpc-gateway/v2/$generator@v2.27.3"
done

protoc -Iproto \
  --go_out=backend/gen \
  --go_opt=paths=source_relative \
  --go-grpc_out=backend/gen \
  --go-grpc_opt=paths=source_relative \
  --grpc-gateway_out=backend/gen \
  --grpc-gateway_opt=paths=source_relative \
  --openapiv2_out=openapi \
  --openapiv2_opt=allow_merge=true,merge_file_name=mis \
  proto/mis/v1/mis.proto

npx --yes swagger2openapi@7.0.8 openapi/mis.swagger.json -o openapi/mis.json
npx --yes openapi-typescript@7.10.1 openapi/mis.json -o frontend/src/shared/api/schema.ts

for file in backend/gen/mis/v1/*.go; do
  sed -E '/^\/\/ Code generated /b
          /^\/\*$/,/^\*\/$/d
          /^[[:space:]]*\/\//d
          s@,[[:space:]]+//.*$@,@' "$file" | gofmt >"$file.tmp"
  mv "$file.tmp" "$file"
done

schema=frontend/src/shared/api/schema.ts
sed -E '/^$/d
        /^[[:space:]]*\/\*\*.*\*\/$/d
        /^[[:space:]]*\/\*\*$/,/^[[:space:]]*\*\/$/d' "$schema" >"$schema.tmp"
mv "$schema.tmp" "$schema"
