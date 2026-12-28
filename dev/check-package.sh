#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root_dir=$(cd -- "$script_dir/.." && pwd)
cd "$root_dir"

version=$(sed -nE 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p' manifest.json | head -n 1)
archive="dist/privacy-containers-${version}.xpi"

TZ=UTC bash dev/package-addon.sh
first_hash=$(sha256sum "$archive" | cut -d ' ' -f 1)
(
  umask 077
  TZ=GMT+8 bash dev/package-addon.sh
)
second_hash=$(sha256sum "$archive" | cut -d ' ' -f 1)

if [[ "$first_hash" != "$second_hash" ]]; then
  printf 'Package is not reproducible: %s != %s\n' "$first_hash" "$second_hash" >&2
  exit 1
fi

# Check the complete, sorted archive listing. Extra files fail just like missing ones.
{
  printf '%s\n' LICENSE manifest.json res/icon{,-48,-96}.png
  find background blocked domain options popup ui utils -type f \
    \( -name '*.js' -o -name '*.css' -o -name '*.html' \)
} | LC_ALL=C sort | diff -u - <(unzip -Z1 "$archive")

printf 'Package contents verified: %s\n' "$archive"
