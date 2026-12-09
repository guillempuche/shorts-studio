#!/bin/sh
# Checks a folder of release binaries before they're published: exactly the expected six, each
# with the SHA-256 its build job wrote right after its smoke test, and unchanged since.
#   sh scripts/check-release-assets.sh <folder>
# Prints one line per binary and exits 1 on the first problem. release.yml runs it in `publish`.

set -eu

dir=${1:?usage: sh scripts/check-release-assets.sh <folder>}
# The one list of what a release ships; the installers ask for these names.
expected="shorts-studio-macos-arm64
shorts-studio-linux-x64
shorts-studio-linux-arm64
shorts-studio-linux-x64-musl
shorts-studio-linux-arm64-musl
shorts-studio-windows-x64.exe"

cd "$dir"
status=0
for name in $expected; do
	if [ ! -f "$name" ]; then
		echo "missing: $name (its build job didn't upload it)" >&2
		status=1
	elif [ ! -f "$name.sha256" ]; then
		echo "missing: $name.sha256 (the hash its smoke-tested file had)" >&2
		status=1
	elif ! sha256sum -c --status "$name.sha256"; then
		echo "changed: $name no longer matches the file its smoke test ran" >&2
		status=1
	else
		echo "ok: $name"
	fi
done
for file in shorts-studio-*; do
	case "$file" in *.sha256) continue ;; esac
	# Whole lines of $expected only, so a name that merely contains an expected one is still caught.
	case "
$expected
" in *"
$file
"*) ;; *)
		echo "unexpected: $file isn't a release asset" >&2
		status=1
		;;
	esac
done
exit "$status"
