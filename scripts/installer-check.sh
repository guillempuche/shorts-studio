#!/bin/sh
# Runs install.sh and uninstall.sh the way a user would, inside one Linux container, and checks
# what they did. CI runs it in each image (.github/workflows/ci.yml, installer-unix) with the pull
# request's own binaries:
#   docker run -v "$PWD:/src:ro" -v "$PWD/release:/release:ro" -e SHORTS_DOWNLOAD_URL=/release \
#     -e SHORTS_VERSION=v… <image> sh /src/scripts/installer-check.sh <glibc | musl | none>
# glibc and musl expect an install; none expects the refusal of a system without a C library loader.

set -eu

expect=${1:?usage: installer-check.sh <glibc | musl | none>}
src=${SRC:-/src}
dir=/tmp/shorts-bin
export HOME=/tmp/home
mkdir -p "$HOME"

# check <what> <command…>: runs the command, and stops the run when it fails.
check() {
	what=$1
	shift
	if "$@"; then echo "ok: $what"; else echo "FAILED: $what" >&2; exit 1; fi
}
contains() { printf '%s' "$1" | grep -q -- "$2"; }
absent() { [ ! -e "$1" ]; }
no_profile_edited() { ! grep -rqs "added by the shorts-studio installer" "$HOME"; }

if [ "$expect" = none ]; then
	status=0
	out=$(sh "$src/install.sh" --dir "$dir" 2>&1) || status=$?
	printf '%s\n' "$out"
	check "a system with no C library loader is refused with exit 1" [ "$status" = 1 ]
	check "the refusal names Nix" contains "$out" "nix run github:"
	check "nothing was installed" absent "$dir/shorts-studio"
	exit 0
fi

if [ "$expect" = musl ] && ! [ -e /usr/lib/libstdc++.so.6 ]; then
	status=0
	out=$(sh "$src/install.sh" --dir "$dir" 2>&1) || status=$?
	printf '%s\n' "$out"
	check "Alpine without libstdc++ is refused with exit 1" [ "$status" = 1 ]
	check "the refusal gives the apk command" contains "$out" "apk add libstdc++ libgcc"
	apk add --no-cache -q libstdc++ libgcc
fi

# Piped, as `curl … | sh` does: the script reads itself from stdin.
out=$(cat "$src/install.sh" | sh -s -- --dir "$dir" 2>&1)
printf '%s\n' "$out"
check "the $expect build was chosen" contains "$out" "$expect"
check "the binary runs" "$dir/shorts-studio" --version
last=$(printf '%s\n' "$out" | tail -1)
check "the last line names the absolute path" [ "$last" = "shorts-studio $SHORTS_VERSION installed at $dir/shorts-studio" ]
check "without a terminal, no profile was edited" no_profile_edited

out=$(cat "$src/install.sh" | sh -s -- --dir "$dir" 2>&1)
check "a second install of the same version downloads nothing" contains "$out" "already installed"
out=$(cat "$src/install.sh" | sh -s -- --dir "$dir" --force 2>&1)
check "--force installs over it" contains "$out" "Installing… ok"

# /proc/version is a file, so no folder can be made under it, even as root.
status=0
sh "$src/install.sh" --dir /proc/version/x >/dev/null 2>&1 || status=$?
check "a folder that can't be written is exit 6" [ "$status" = 6 ]
status=0
SHORTS_DOWNLOAD_URL=/nowhere sh "$src/install.sh" --dir "$dir" --force >/dev/null 2>&1 || status=$?
check "a release that isn't there is exit 3" [ "$status" = 3 ]

out=$(sh "$src/uninstall.sh" --dir "$dir" 2>&1)
printf '%s\n' "$out"
check "uninstall removed the binary" absent "$dir/shorts-studio"
status=0
sh "$src/uninstall.sh" --dir "$dir" --purge >/dev/null 2>&1 || status=$?
check "--purge without a terminal is refused with exit 2" [ "$status" = 2 ]
