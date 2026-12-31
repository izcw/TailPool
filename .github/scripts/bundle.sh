#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../service/release"
version=${1:?version required}
prefix="TailPool-$version"
mkdir assets
temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
packages=()
for suffix in Windows-{x64,ARM64}.zip macOS-Universal.zip Linux-{x64,ARM64}.tar.gz; do
  archive="TailPool-$suffix"
  case "$archive" in
    *.zip) unzip -q "$archive" -d "$temp" ;;
    *.tar.gz) tar -xzf "$archive" -C "$temp" ;;
  esac
  (
    cd "$temp/${archive%%.*}"
    # Windows writes a UTF-8 BOM and CRLF.
    sed '1s/^\xEF\xBB\xBF//;s/\r$//' SHA256.txt | sha256sum -c -
    grep -Fq "TailPool $version " START-HERE.txt
    test -s THIRD-PARTY-NOTICES.txt
  )
  cp "$archive" "assets/$prefix-$suffix"
  packages+=("$prefix-$suffix")
done
cd assets
zip -0q "$prefix-All.zip" "${packages[@]}"
unzip -tq "$prefix-All.zip"
sha256sum "${packages[@]}" "$prefix-All.zip" > "$prefix-SHA256SUMS.txt"
