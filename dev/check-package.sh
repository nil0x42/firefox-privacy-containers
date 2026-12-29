#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root_dir=$(cd -- "$script_dir/.." && pwd)
cd "$root_dir"

version=$(node -p "require('./manifest.json').version")
archive="dist/amo/privacy-containers-${version}.xpi"
dev_archive="dist/privacy-containers-dev.xpi"

TZ=UTC bash dev/package-addon.sh
first_hash=$(sha256sum "$archive" "$dev_archive")
(
  umask 077
  TZ=GMT+8 bash dev/package-addon.sh
)
sha256sum --check <<< "$first_hash"
unzip -p "$dev_archive" manifest.json | cmp - manifest.json
unzip -p "$archive" manifest.json | node --input-type=module -e '
  import assert from "node:assert/strict";
  import { readFileSync } from "node:fs";
  const expected = JSON.parse(readFileSync("manifest.json"));
  expected.name = expected.action.default_title = "Privacy Containers";
  expected.browser_specific_settings.gecko.id = "privacy-containers@addon";
  assert.deepEqual(JSON.parse(readFileSync(0)), expected);
'

# Check the complete, sorted archive listing. Extra files fail just like missing ones.
{
  printf '%s\n' LICENSE manifest.json res/icon{,-48,-96}.png
  find background blocked domain options popup ui utils -type f \
    \( -name '*.js' -o -name '*.css' -o -name '*.html' \)
} | LC_ALL=C sort | diff -u - <(unzip -Z1 "$archive")

printf 'Package contents verified: %s\n' "$archive"
