#!/usr/bin/env bash
# Checks the links of the built site in dist/ with lychee (https://lychee.cli.rs).
#
#   scripts/check-links.sh internal   links and anchors within this site, without network
#   scripts/check-links.sh external   links to other sites
set -euo pipefail

cd "$(dirname "$0")/.."
dist="$PWD/dist"
site='https://versatiles\.org'

if [ ! -f "$dist/index.html" ]; then
	echo 'dist/ is missing: run "npm run build" first' >&2
	exit 1
fi

args=(--no-progress --root-dir "$dist" --index-files index.html)

case "${1:-}" in
	internal)
		# Absolute links to pages of this build are checked in dist/, so a new page can be linked
		# before its first deploy. Other paths, e.g. /tools/, are sites of other repositories.
		pages=$(cd "$dist" && printf '%s|' */ | sed 's#/|#|#g; s#|$##')
		args+=(--offline --include-fragments)
		args+=(--remap "^$site/($pages)(/.*)?\$ file://$dist/\$1\$2")
		args+=(--remap "^$site/?(#.*)?\$ file://$dist/index.html\$1")
		# The sponsors page is only generated on main, so a pull request is built without it.
		if [ ! -d "$dist/sponsors" ]; then
			echo 'No sponsors page in this build: links to /sponsors/ are not checked'
			args+=(--exclude "^file://$dist/sponsors(/|#|\$)")
		fi
		;;
	external)
		args+=(--exclude '^file://' --max-retries 2 --timeout 20 --host-concurrency 4)
		# npm answers every script with 403. The same status from other sites mostly means
		# "no robots" too, and 429 "too many requests": neither says that a link is broken.
		args+=(--exclude '^https://www\.npmjs\.com/' --accept '200..=299,403,429')
		# Works in browsers, but its server leaves out an intermediate certificate.
		args+=(--exclude '^https://s2gm\.land\.copernicus\.eu/')
		# Down, like the map server next to it: remove this when that is back, see
		# https://github.com/versatiles-org/orthophotos/issues/91
		args+=(--exclude '^https://geoportal\.co\.me/')
		;;
	*)
		echo "Usage: $0 internal|external" >&2
		exit 1
		;;
esac

# lychee's own glob, so it also works in the old bash of macOS
exec lychee "${args[@]}" "$dist/**/*.html"
