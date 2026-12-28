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

contents=$(unzip -Z1 "$archive")
for required_path in manifest.json background/app.js domain/{config,cookies,host-rules,proxies,site-data,ui-state}.js \
  ui/icons.js options/app.html options/{appearance,cards,container-import,container-order,picker,proxy-picker,shortcut-assignments,shortcut-fields}.js \
  options/{site-actions,site-data,site-editor,site-table,transfer-actions}.js \
  options/site-data.css utils/{cookies,site-data,web-storage}.js popup/popup.html blocked/blocked.html; do
  if ! grep -Fxq "$required_path" <<<"$contents"; then
    printf 'Package is missing %s\n' "$required_path" >&2
    exit 1
  fi
done

for icon_path in res/icon-48.png res/icon-96.png res/icon.png; do
  if ! grep -Fxq "$icon_path" <<<"$contents"; then
    printf 'Package is missing %s\n' "$icon_path" >&2
    exit 1
  fi
done

if grep -Eq '(^|/)(tests|dev|dist|node_modules|\.git|\.github)/|(^|/)(README|package(-lock)?\.json)$' <<<"$contents"; then
  printf 'Package contains development-only files:\n' >&2
  grep -E '(^|/)(tests|dev|dist|node_modules|\.git|\.github)/|(^|/)(README|package(-lock)?\.json)$' <<<"$contents" >&2
  exit 1
fi

printf 'Package contents verified: %s\n' "$archive"
