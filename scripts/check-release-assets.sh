#!/bin/sh
# Checks a folder of release binaries before they're published: exactly the expected six, each
# with the SHA-256 its build job wrote right after its smoke test, and unchanged since.
#   sh scripts/check-release-assets.sh <folder>
# Prints one line per binary or problem, and exits 1 if there was any problem. release.yml runs it
# in `publish`.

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

# One sha256sum for all the files, not one each: starting a program is slow on Windows, where CI also
# runs this script's tests.
set --
for name in $expected; do
	if [ -f "$name" ] && [ -f "$name.sha256" ]; then set -- "$@" "$name.sha256"; fi
done
results=
# It exits 1 when any file fails; each binary's own line below says which.
if [ "$#" -gt 0 ]; then results=$(sha256sum -c "$@") || true; fi

for name in $expected; do
	if [ ! -f "$name" ]; then
		echo "missing: $name (its build job didn't upload it)" >&2
		status=1
	elif [ ! -f "$name.sha256" ]; then
		echo "missing: $name.sha256 (the hash its smoke-tested file had)" >&2
		status=1
	else
		# FAILED comes first, so an OK for the same name from another hash file can't hide it.
		case "
$results
" in
		*"
$name: FAILED"*) unchanged=no ;;
		*"
$name: OK
"*) unchanged=yes ;;
		# No result for this name, as when its hash file names another binary.
		*) unchanged=no ;;
		esac
		if [ "$unchanged" = yes ]; then
			echo "ok: $name"
		else
			echo "changed: $name no longer matches the file its smoke test ran" >&2
			status=1
		fi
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
