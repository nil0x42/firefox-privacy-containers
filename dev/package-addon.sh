#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root_dir=$(cd -- "$script_dir/.." && pwd)
cd "$root_dir"

current_version=$(node -p "require('./manifest.json').version")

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
find "$stage_dir" -type f -exec chmod 0644 -- {} +

build_archive() (
  local archive="$root_dir/dist/$1"
  cd "$stage_dir"
  "$root_dir/node_modules/.bin/web-ext" lint --warnings-as-errors --source-dir .
  find . -type f -exec touch -d "@$archive_epoch" -- {} +
  rm -f -- "$archive"
  LC_ALL=C find . -type f -printf '%P\n' |
    LC_ALL=C sort |
    TZ=UTC zip -X -q "$archive" -@
)

mkdir -p dist/amo
build_archive privacy-containers-dev.xpi

# Removing a temporary add-on clears Firefox storage for its ID. Only the
# separate AMO package may share the installed extension's identity.
sed -i 's/"privacy-containers-dev@addon"/"privacy-containers@addon"/; s/"Privacy Containers (Dev)"/"Privacy Containers"/g' "$stage_dir/manifest.json"
build_archive "amo/privacy-containers-${current_version}.xpi"
printf 'Temporary testing: dist/privacy-containers-dev.xpi\n'
printf 'AMO upload only:   dist/amo/privacy-containers-%s.xpi\n' "$current_version"
