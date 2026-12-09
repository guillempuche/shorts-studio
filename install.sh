#!/bin/sh
# Installs or upgrades shorts-studio on macOS (Apple Silicon) or Linux (x64 or arm64, glibc or
# musl): checks this computer first, downloads the build for it from GitHub Releases, checks its
# SHA-256, checks that it starts, then offers to put it on PATH.
#
#   curl -fsSL https://raw.githubusercontent.com/guillempuche/shorts-studio/main/install.sh | sh
#   curl -fsSL …/install.sh | sh -s -- --version v2026.12.8-1 --dir ~/bin --no-modify-path
#
# Flags (each also an environment variable; a flag wins):
#   --version <tag>      SHORTS_VERSION       a release tag (default: the latest)
#   --dir <folder>       SHORTS_INSTALL_DIR   where to put it (default: ~/.local/bin, no sudo)
#   --modify-path        SHORTS_MODIFY_PATH=yes   add the folder to PATH without asking
#   --no-modify-path     SHORTS_MODIFY_PATH=no    never edit PATH or a shell profile
#   --force                                   reinstall even when that version is installed
#   --help
# SHORTS_DOWNLOAD_URL   a URL or a local folder holding the release's files (the binary and
#                       checksums.txt), as a mirror for machines without GitHub access
# SHORTS_SYSTEM_ROOT    for tests: where the C library's loader, its libraries and
#                       /proc/cpuinfo are looked for (default: /)
#
# Without a terminal (an agent, CI) it never asks anything and leaves PATH alone, and its last
# line is always `shorts-studio <version> installed at <absolute path>`. Exit codes:
#   0 installed or already installed    1 this computer isn't supported    2 bad option
#   3 network or download               4 checksum mismatch                5 installed file won't start
#   6 install folder not writable

set -eu

REPO="guillempuche/shorts-studio"
BINARY="shorts-studio"
RELEASES="https://github.com/$REPO/releases"
DOCS="https://github.com/$REPO#install"
# Marks every line the installer adds to a profile, so uninstall.sh removes exactly those.
MARKER="# added by the shorts-studio installer"

main() {
	parse_flags "$@"
	setup_output
	check_computer
	check_folder
	resolve_version
	install_binary
	set_path
	finish
}

# --- output -----------------------------------------------------------------------------------

setup_output() {
	interactive=0
	if [ -t 2 ] && [ "${CI:-}" != true ] && (: </dev/tty) 2>/dev/null; then interactive=1; fi
	if [ -t 2 ] && [ -z "${NO_COLOR:-}" ]; then
		red=$(printf '\033[0;31m') yellow=$(printf '\033[1;33m') off=$(printf '\033[0m')
	else
		red='' yellow='' off=''
	fi
}

say() { printf '%s\n' "$*"; }
warn() { printf '%swarning:%s %s\n' "${yellow:-}" "${off:-}" "$*" >&2; }
# fail <exit code> <what happened> [what to do]
fail() {
	code=$1
	shift
	printf '%serror:%s %s\n' "${red:-}" "${off:-}" "$1" >&2
	[ $# -lt 2 ] || printf '  %s\n' "$2" >&2
	exit "$code"
}

# Prints the header comment, lines 2-25, so keep the range in step with it. Piped through sh
# there's no file to read, and only the usage line shows.
usage() {
	sed -n '2,25p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//' || true
	say "Usage: install.sh [--version <tag>] [--dir <folder>] [--modify-path | --no-modify-path] [--force]"
}

parse_flags() {
	version=${SHORTS_VERSION:-}
	install_dir=${SHORTS_INSTALL_DIR:-}
	modify=${SHORTS_MODIFY_PATH:-}
	force=0
	while [ $# -gt 0 ]; do
		case "$1" in
		--version) [ $# -ge 2 ] || fail 2 "--version needs a tag, such as v2026.12.8-1."; version=$2; shift ;;
		--version=*) version=${1#*=} ;;
		--dir) [ $# -ge 2 ] || fail 2 "--dir needs a folder."; install_dir=$2; shift ;;
		--dir=*) install_dir=${1#*=} ;;
		--modify-path) modify=yes ;;
		--no-modify-path) modify=no ;;
		--force) force=1 ;;
		-h | --help) usage; exit 0 ;;
		*) fail 2 "Unknown option: $1" "Options: --version <tag>, --dir <folder>, --modify-path, --no-modify-path, --force, --help." ;;
		esac
		shift
	done
	case "$modify" in "" | yes | no) ;; *) fail 2 "SHORTS_MODIFY_PATH must be yes or no, not \"$modify\"." ;; esac
	if [ -z "$install_dir" ]; then
		[ -n "${HOME:-}" ] || fail 2 "HOME isn't set, so there's no default install folder." "Choose one: --dir <folder>."
		install_dir="$HOME/.local/bin"
	fi
	# One spelling, so the PATH match below can't miss on a trailing slash.
	while [ "${install_dir%/}" != "$install_dir" ] && [ "$install_dir" != / ]; do install_dir=${install_dir%/}; done
	case "$install_dir" in /*) ;; *) install_dir="$(pwd)/$install_dir" ;; esac
}

# --- this computer ----------------------------------------------------------------------------

check_computer() {
	root=${SHORTS_SYSTEM_ROOT:-}
	os_name=$(uname -s)
	cpu=$(uname -m)
	case "$os_name" in
	Darwin) os=macos ;;
	Linux) os=linux ;;
	*) fail 1 "install.sh is for macOS and Linux; this computer runs $os_name." \
		"On Windows, in PowerShell: irm https://raw.githubusercontent.com/$REPO/main/install.ps1 | iex" ;;
	esac
	case "$cpu" in
	x86_64 | amd64) arch=x64 ;;
	arm64 | aarch64) arch=arm64 ;;
	*) fail 1 "shorts-studio runs on 64-bit Intel/AMD and ARM processors; this one is $cpu." "The systems it runs on: $DOCS" ;;
	esac
	if [ "$os" = macos ]; then
		# A terminal running under Rosetta reports x86_64 on an Apple Silicon Mac.
		if [ "$arch" = x64 ]; then
			if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then
				arch=arm64
			else
				fail 1 "shorts-studio needs a Mac with Apple Silicon (M1 or newer); this one has an Intel processor."
			fi
		fi
		macos_version=$(sw_vers -productVersion 2>/dev/null || echo "")
		if [ -n "$macos_version" ] && [ "${macos_version%%.*}" -lt 13 ] 2>/dev/null; then
			fail 1 "shorts-studio needs macOS 13 or newer; this Mac runs $macos_version." "Update macOS in System Settings → General → Software Update."
		fi
		asset="$BINARY-macos-arm64"
		say "Checking this computer… Apple Silicon, macOS ${macos_version:-?}"
		return
	fi
	if [ "$arch" = x64 ] && [ -r "$root/proc/cpuinfo" ] && ! grep -qw sse4_2 "$root/proc/cpuinfo"; then
		fail 1 "This processor is too old for shorts-studio: it lacks SSE4.2 (processors from before about 2009)." "The systems it runs on: $DOCS"
	fi
	if [ "$arch" = x64 ]; then glibc_loader=/lib64/ld-linux-x86-64.so.2 musl_loader=/lib/ld-musl-x86_64.so.1
	else glibc_loader=/lib/ld-linux-aarch64.so.1 musl_loader=/lib/ld-musl-aarch64.so.1; fi
	if [ -e "$root$glibc_loader" ]; then
		asset="$BINARY-linux-$arch"
		libc=glibc
	elif [ -e "$root$musl_loader" ]; then
		asset="$BINARY-linux-$arch-musl"
		libc=musl
		if ! has_library libstdc++.so.6 || ! has_library libgcc_s.so.1; then
			if command -v apk >/dev/null 2>&1; then
				fail 1 "shorts-studio needs two libraries this system lacks: libstdc++ and libgcc." "Add them, then run this again: apk add libstdc++ libgcc"
			fi
			fail 1 "shorts-studio needs two libraries this system lacks: libstdc++ and libgcc." "Install them with your package manager, then run this again."
		fi
	elif [ -e "$root/lib/ld-linux-armhf.so.3" ]; then
		fail 1 "This is a 32-bit ARM system on a 64-bit processor (such as 32-bit Raspberry Pi OS); shorts-studio needs a 64-bit one." "The systems it runs on: $DOCS"
	else
		fail 1 "This Linux has neither glibc's nor musl's loader, so no shorts-studio build can start here (NixOS?)." \
			"Use Nix instead: nix run github:$REPO -- doctor"
	fi
	say "Checking this computer… Linux, $arch, $libc"
}

has_library() {
	for folder in /usr/lib /lib /usr/local/lib; do [ -e "$root$folder/$1" ] && return 0; done
	return 1
}

check_folder() {
	if ! mkdir -p "$install_dir" 2>/dev/null || ! [ -w "$install_dir" ]; then
		fail 6 "Can't write to $install_dir." "Choose another folder: --dir <folder> (or SHORTS_INSTALL_DIR)."
	fi
	target="$install_dir/$BINARY"
	staged=""
	tmp_dir=$(mktemp -d)
	trap cleanup EXIT
	# A signal becomes an exit (128 + its number), so the EXIT trap above still cleans up: dash
	# skips it when a signal ends the shell.
	trap 'exit 130' INT
	trap 'exit 143' TERM
}

cleanup() {
	[ -z "${tmp_dir:-}" ] || rm -rf "$tmp_dir"
	[ -z "${staged:-}" ] || rm -f "$staged"
}

# --- downloading ------------------------------------------------------------------------------

resolve_version() {
	source_url=${SHORTS_DOWNLOAD_URL:-}
	from_latest=0
	if [ -z "$source_url" ]; then
		have_curl=0
		command -v curl >/dev/null 2>&1 && have_curl=1
		if [ "$have_curl" = 0 ] && ! command -v wget >/dev/null 2>&1; then
			fail 1 "Downloading needs curl or wget, and neither is installed." "Install one (for example: sudo apt install curl), then run this again."
		fi
		if [ -z "$version" ]; then
			from_latest=1
			if [ "$have_curl" = 1 ]; then
				# The redirect names the tag, so the binary and its checksums come from one release,
				# without GitHub's rate-limited API.
				latest_url=$(curl -fsSIL -o /dev/null -w '%{url_effective}' --connect-timeout 15 --retry 3 --retry-delay 1 "$RELEASES/latest" 2>/dev/null) || latest_url=""
				version=${latest_url##*/tag/}
				[ -n "$latest_url" ] && [ "$version" != "$latest_url" ] ||
					fail 3 "Couldn't find the latest release on GitHub." "Check your connection$(proxy_hint), or name one: --version v… (see $RELEASES)."
			fi
		fi
		if [ -n "$version" ]; then source_url="$RELEASES/download/$version"; else source_url="$RELEASES/latest/download"; fi
	fi
	installed_version=""
	if [ -x "$target" ]; then installed_version=$("$target" --version </dev/null 2>/dev/null | awk '{print $NF}') || installed_version=""; fi
	if [ -n "$version" ] && [ "$installed_version" = "$version" ] && [ "$force" = 0 ]; then
		say "shorts-studio $version is already installed; nothing to download (--force reinstalls it)."
		already=1
		return
	fi
	already=0
}

proxy_hint() {
	for name in HTTPS_PROXY https_proxy ALL_PROXY all_proxy; do
		eval "value=\${$name:-}"
		if [ -n "$value" ]; then printf ' or the proxy in %s' "$name"; return; fi
	done
	printf ' or proxy'
}

# fetch <file name> <destination> [progress]
fetch() {
	case "$source_url" in
	http://* | https://*) ;;
	*)
		folder=${source_url#file://}
		# A file missing from a local mirror reads as a 404, like a missing release asset.
		cp "$folder/$1" "$2" 2>/dev/null || download_failed "$1" "not in $folder" 404
		return
		;;
	esac
	url="$source_url/$1"
	if command -v curl >/dev/null 2>&1; then
		if [ "${3:-}" = progress ] && [ "$interactive" = 1 ]; then
			# The bar goes to the terminal; a failure then shows curl's own line above ours.
			status=$(curl -L --progress-bar --connect-timeout 15 --retry 3 --retry-delay 1 -w '%{http_code}' -o "$2" "$url") ||
				download_failed "$1" "curl's error above" ""
		else
			status=$(curl -sSL --connect-timeout 15 --retry 3 --retry-delay 1 -w '%{http_code}' -o "$2" "$url" 2>"$tmp_dir/curl.err") ||
				download_failed "$1" "$(tail -1 "$tmp_dir/curl.err")" ""
		fi
		[ "$status" = 200 ] || download_failed "$1" "HTTP $status" "$status"
	else
		if ! wget -q -T 15 -O "$2" "$url" 2>"$tmp_dir/wget.err"; then
			reason=$(tail -1 "$tmp_dir/wget.err")
			download_failed "$1" "${reason:-a network error}" "$(grep -o '[0-9][0-9][0-9]' "$tmp_dir/wget.err" | head -1)"
		fi
	fi
}

# download_failed <file> <why> <HTTP status, if any>
download_failed() {
	if [ "$3" = 404 ]; then
		if [ "$from_latest" = 1 ] && [ -n "$version" ]; then
			fail 3 "The latest release ($version) has no $1 yet." "It comes with the next release; until then see $RELEASES."
		fi
		fail 3 "There's no $1 for ${version:-this release}." "See the releases there are: $RELEASES"
	fi
	fail 3 "Couldn't download $1 ($2)." "Check your connection$(proxy_hint), then run this again."
}

sha256_of() {
	if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
	else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

install_binary() {
	[ "$already" = 0 ] || return 0
	if [ -n "$installed_version" ] && [ -n "$version" ]; then
		case $(compare_versions "$installed_version" "$version") in
		older) say "Upgrading shorts-studio $installed_version → $version" ;;
		newer) say "Downgrading shorts-studio $installed_version → $version" ;;
		*) say "Reinstalling shorts-studio $version" ;;
		esac
	fi
	say "Downloading shorts-studio ${version:-(latest)} for $(printf '%s' "$asset" | sed "s/^$BINARY-//")…"
	fetch "$asset" "$tmp_dir/$asset" progress
	fetch checksums.txt "$tmp_dir/checksums.txt"
	# sha256sum puts a * before the name when it read the file in binary mode.
	expected=$(grep " \*\{0,1\}$asset\$" "$tmp_dir/checksums.txt" | cut -d' ' -f1)
	[ -n "$expected" ] || fail 4 "checksums.txt has no entry for $asset." "Run this again; if it keeps happening, open an issue: https://github.com/$REPO/issues"
	if [ "$(sha256_of "$tmp_dir/$asset")" != "$expected" ]; then
		if [ "$from_latest" = 1 ] && [ -z "$version" ]; then
			fail 4 "The download of $asset doesn't match its checksum." "A release may have come out meanwhile: run this again."
		fi
		fail 4 "The download of $asset doesn't match its checksum." "Run this again. If it keeps happening, something is changing the download on the way: open an issue."
	fi
	say "Checking the download… ok"

	# Next to the old file, then renamed over it: a running shorts-studio keeps its own copy,
	# and a binary that won't start never replaces one that does.
	staged="$install_dir/.$BINARY.$$"
	cp "$tmp_dir/$asset" "$staged" 2>/dev/null || fail 6 "Can't write to $install_dir." "Choose another folder: --dir <folder>."
	chmod 755 "$staged"
	set +e
	started=$("$staged" --version </dev/null 2>&1)
	start_status=$?
	set -e
	if [ "$start_status" != 0 ]; then
		# 132 is 128 + SIGILL: the CPU met an instruction it doesn't have.
		if [ "$start_status" = 132 ]; then
			fail 5 "shorts-studio doesn't start on this processor (illegal instruction): it needs SSE4.2." "The systems it runs on: $DOCS"
		fi
		fail 5 "shorts-studio was downloaded but doesn't start: $(printf '%s' "$started" | head -1)" "The systems it runs on: $DOCS"
	fi
	mv -f "$staged" "$target"
	staged=""
	version=$(printf '%s' "$started" | awk '{print $NF}')
	say "Installing… ok"
}

# compare_versions <a> <b>: "older" when a < b, "newer" when a > b, else "same" (v2026.12.8-1).
compare_versions() {
	printf '%s\n%s\n' "$1" "$2" | awk -F'[.-]' '
		{ sub(/^v/, ""); for (i = 1; i <= 4; i++) v[NR, i] = ($i == "" ? 0 : $i) + 0 }
		END {
			for (i = 1; i <= 4; i++) {
				if (v[1, i] < v[2, i]) { print "older"; exit }
				if (v[1, i] > v[2, i]) { print "newer"; exit }
			}
			print "same"
		}'
}

# --- PATH -------------------------------------------------------------------------------------

set_path() {
	path_note=""
	on_path=0
	case ":$PATH:" in *":$install_dir:"* | *":$install_dir/:"*) on_path=1 ;; esac
	if [ -n "${GITHUB_PATH:-}" ] && [ "$modify" != no ]; then
		printf '%s\n' "$install_dir" >>"$GITHUB_PATH"
		say "Added $install_dir to this GitHub Actions job's PATH."
	fi
	if [ "$on_path" = 1 ]; then
		found=$(command -v "$BINARY" 2>/dev/null || true)
		if [ -n "$found" ] && [ "$found" != "$target" ]; then
			warn "this shell still runs $found, which comes earlier on PATH than $target."
		fi
		return
	fi
	choose_profile
	line="export PATH=\"$install_dir:\$PATH\""
	answer=$modify
	if [ -z "$answer" ] && [ "$interactive" = 1 ] && [ -n "$profile" ]; then
		printf 'Add %s to your PATH in %s? [Y/n] ' "$install_dir" "$(tidy "$profile")" >/dev/tty
		read -r reply </dev/tty || reply=n
		case "$reply" in "" | y | Y | yes | Yes) answer=yes ;; *) answer=no ;; esac
	fi
	if [ "$answer" = yes ] && [ -n "$profile" ] && add_to_profile; then
		path_note="new"
		return
	fi
	path_note="missing"
	if [ -n "$profile" ]; then
		say "$install_dir isn't on your PATH. To add it, put this line in $(tidy "$profile"):"
	else
		say "$install_dir isn't on your PATH. To add it, put this in your shell's startup file:"
	fi
	say "  $line"
}

# The profile the user's login shell reads, for their OS; empty when we don't know how to edit it.
choose_profile() {
	shell_name=${SHELL:-sh}
	shell_name=${shell_name##*/}
	fish_profile=""
	case "$shell_name" in
	zsh)
		zdir=${ZDOTDIR:-$HOME}
		if [ "$os" = macos ]; then profile="$zdir/.zprofile"; else profile="$zdir/.zshrc"; fi
		;;
	bash)
		if [ "$os" = macos ]; then
			# bash reads the first of these that exists; creating .bash_profile would hide .profile.
			profile="$HOME/.bash_profile"
			for candidate in "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile"; do
				if [ -e "$candidate" ]; then profile=$candidate; break; fi
			done
		else
			profile="$HOME/.bashrc"
		fi
		;;
	fish)
		fish_profile="${XDG_CONFIG_HOME:-$HOME/.config}/fish/conf.d/$BINARY.fish"
		profile=$fish_profile
		;;
	sh | dash | ash | ksh | mksh) profile="$HOME/.profile" ;;
	*) profile="" ;;
	esac
}

add_to_profile() {
	if [ -n "$fish_profile" ]; then
		if ! mkdir -p "$(dirname "$fish_profile")" 2>/dev/null ||
			! printf '%s\nfish_add_path %s\n' "$MARKER" "$install_dir" >"$fish_profile" 2>/dev/null; then
			warn "couldn't write $fish_profile."
			return 1
		fi
	elif [ -f "$profile" ] && grep -qF "$MARKER" "$profile" && grep -qF "$install_dir" "$profile"; then
		say "$(tidy "$profile") already puts $install_dir on PATH."
		return 0
	else
		# A newline first only when the file doesn't end with one, so uninstalling leaves it as it was.
		if [ -s "$profile" ] && [ -n "$(tail -c 1 "$profile")" ]; then printf '\n' >>"$profile" 2>/dev/null || true; fi
		printf '%s  %s\n' "$line" "$MARKER" >>"$profile" 2>/dev/null || { warn "couldn't write $profile."; return 1; }
	fi
	say "Added $install_dir to your PATH in $(tidy "$profile"); open a new terminal to use it."
}

# For messages only: the folder as people write it, ~ for the home folder.
# shellcheck disable=SC2088
tidy() { case "$1" in "$HOME"/*) printf '~/%s' "${1#"$HOME"/}" ;; *) printf '%s' "$1" ;; esac; }

# --- the end ----------------------------------------------------------------------------------

finish() {
	say ""
	say "If an agent runs shorts-studio mcp serve, restart it to use this version."
	say "To connect Claude Code: claude mcp add shorts-studio -- $target mcp serve"
	if [ "$path_note" = "" ]; then
		say "Next: shorts-studio doctor   (it checks ffmpeg and your API keys, and says how to fix what's missing)"
	else
		say "Next: $target doctor   (it checks ffmpeg and your API keys, and says how to fix what's missing)"
		[ "$path_note" = new ] || say "      or, in this terminal: export PATH=\"$install_dir:\$PATH\""
	fi
	say "shorts-studio $version installed at $target"
}

main "$@"
