#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root_dir=$(cd -- "$script_dir/.." && pwd)
cd "$root_dir"

manifest='manifest.json'
current_version=$(sed -nE 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p' "$manifest" | head -n 1)

if [[ -z "$current_version" ]]; then
  printf 'Could not find a version in %s\n' "$manifest" >&2
  exit 1
fi

if (( $# != 0 )); then
  printf 'Usage: %s\n' "$0" >&2
  printf 'The package version is read from manifest.json.\n' >&2
  exit 1
fi

stage_dir=$(mktemp -d)
trap 'rm -rf -- "$stage_dir"' EXIT

cp --parents manifest.json LICENSE res/*.png \
  {background,domain,ui,utils}/*.js \
  {blocked,options,popup}/*.{css,html,js} "$stage_dir/"

archive_epoch=${SOURCE_DATE_EPOCH:-946684800}
if [[ ! "$archive_epoch" =~ ^[0-9]+$ ]]; then
  printf 'SOURCE_DATE_EPOCH must be a non-negative integer.\n' >&2
  exit 1
fi
find "$stage_dir" -exec touch -d "@$archive_epoch" -- {} +
find "$stage_dir" -type f -exec chmod 0644 -- {} +

mkdir -p dist
archive="privacy-containers-${current_version}.xpi"
archive_path="$root_dir/dist/$archive"

"$root_dir/node_modules/.bin/web-ext" lint --warnings-as-errors --source-dir "$stage_dir"
rm -f -- "$archive_path"
(
  cd "$stage_dir"
  LC_ALL=C find . -type f -printf '%P\n' |
    LC_ALL=C sort |
    TZ=UTC zip -X -q "$archive_path" -@
)

printf 'Created archive: dist/%s\n' "$archive"
