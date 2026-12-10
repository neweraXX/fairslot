#!/bin/sh
# Gọi forge trong container: binary thật (không qua shim npm), solc cache trong .home của repo.
export HOME="$(pwd)/.home"; mkdir -p "$HOME"
B=$(find node_modules/@foundry-rs -type f -path '*/bin/forge' | head -1)
[ -x "$B" ] || { echo "khong thay forge, chay npm install truoc"; exit 2; }
exec "$B" "$@"
