#!/usr/bin/env bash
# Installs the link checker lychee on a GitHub runner (Linux, x86_64), for the following steps.
# To update it, change the version and the checksum, which is in the .sha256 file of the release.
set -euo pipefail

version=0.24.2
checksum=1f4e0ef7f6554a6ed33dd7ac144fb2e1bbed98598e7af973042fc5cd43951c9a

name=lychee-x86_64-unknown-linux-gnu
folder="$RUNNER_TEMP/lychee"
mkdir -p "$folder"
curl -sSfL --retry 3 --max-time 60 -o "$folder/$name.tar.gz" \
	"https://github.com/lycheeverse/lychee/releases/download/lychee-v$version/$name.tar.gz"
echo "$checksum  $folder/$name.tar.gz" | sha256sum --check
tar -xzf "$folder/$name.tar.gz" -C "$folder"
"$folder/$name/lychee" --version
echo "$folder/$name" >> "$GITHUB_PATH"
