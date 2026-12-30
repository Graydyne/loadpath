#!/usr/bin/env bash
# Puts a source archive that matches its pinned sha256 into a folder, and prints its path:
#
#   scripts/pinned-source.sh <sha256> <folder> <file name> [--from <folder>]... <url>...
#
# It takes the first match among: <folder> itself, each --from folder, each URL. A copy that does
# not match is never used: publishers replace files at the same address (dhondt.de did, 2026-12-18).
set -euo pipefail

pin=$1
folder=$2
name=$3
shift 3

sha256_of() {
  if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1
}

kept="$folder/$name"
part="$kept.part"
trap 'rm -f "$part"' EXIT
mkdir -p "$folder"

# Keeps the copy in $part if it matches the pin, and ends the script.
keep_if_pinned() { # where it came from
  local got
  got=$(sha256_of "$part")
  if [[ $got == "$pin" ]]; then
    mv "$part" "$kept"
    echo "$kept"
    exit 0
  fi
  echo "$name from $1 is not the pinned file: its sha256 is $got" >&2
}

from=("$folder")
while [[ ${1:-} == --from ]]; do
  from+=("$2")
  shift 2
done
for dir in "${from[@]}"; do
  if [[ -f "$dir/$name" ]]; then
    cp "$dir/$name" "$part"
    keep_if_pinned "$dir"
  fi
done
for url in "$@"; do
  # Without --retry: with it, macOS's curl 8.14 exits 0 even when the download failed.
  if curl -fsSL -o "$part" "$url"; then
    keep_if_pinned "$url"
  else
    echo "$name could not be downloaded from $url" >&2
  fi
done

cat >&2 <<EOF

No copy of $name matches its pin, sha256 $pin.
Do not change the pin to make this pass: the file behind an address may have been replaced, so
compare it with the original first. Every Loadpath installer that ships this solver holds a
verified original, in its resources folder under tools/licenses/calculix-<version>-pastix/recipe/.
Put a verified original in $folder and run this again.
EOF
exit 1
