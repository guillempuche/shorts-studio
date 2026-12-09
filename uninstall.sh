#!/bin/sh
# Removes shorts-studio from macOS or Linux: the binary, the PATH lines install.sh added and the
# cache. Then it asks whether to delete your posts, settings and spend ledger too (no, unless you
# say yes), and puts them in the Trash where there is one.
#
#   curl -fsSL https://raw.githubusercontent.com/guillempuche/shorts-studio/main/uninstall.sh | sh
#
# Flags (each also an environment variable; a flag wins):
#   --dir <folder>   SHORTS_INSTALL_DIR           where the binary is (default: ~/.local/bin)
#   --keep-data      SHORTS_UNINSTALL_DATA=keep   keep posts and settings without asking
#   --purge          delete them too: only with you at a terminal, which still asks you to type
#                    "delete". Deleting your posts and ledger is your decision, not an agent's.
#   --help
#
# It never deletes a folder that isn't named shorts-studio (one you chose with SHORTS_POSTS_DIR,
# say), the outbox or notes folders, or anything outside your home folder. Exit codes: 0 done or
# nothing to do, 2 bad option (or --purge without a terminal).

set -eu

BINARY="shorts-studio"
MARKER="# added by the shorts-studio installer"

main() {
	parse_flags "$@"
	interactive=0
	if [ -t 2 ] && [ "${CI:-}" != true ] && (: </dev/tty) 2>/dev/null; then interactive=1; fi
	[ "$data_choice" != purge ] || [ "$interactive" = 1 ] ||
		fail 2 "Deleting your posts and spend ledger is your decision, so --purge needs you at a terminal." "Run it in your own terminal."
	find_folders
	remove_program
	remove_cache
	decide_data
}

say() { printf '%s\n' "$*"; }
# fail <exit code> <what happened> [what to do]
fail() {
	code=$1
	shift
	printf 'error: %s\n' "$1" >&2
	[ $# -lt 2 ] || printf '  %s\n' "$2" >&2
	exit "$code"
}

parse_flags() {
	install_dir=${SHORTS_INSTALL_DIR:-}
	data_choice=${SHORTS_UNINSTALL_DATA:-}
	case "$data_choice" in "" | keep) ;; *) fail 2 "SHORTS_UNINSTALL_DATA can only be keep; to delete data, use --purge in your own terminal." ;; esac
	while [ $# -gt 0 ]; do
		case "$1" in
		--dir) [ $# -ge 2 ] || fail 2 "--dir needs a folder."; install_dir=$2; shift ;;
		--dir=*) install_dir=${1#*=} ;;
		--keep-data) data_choice=keep ;;
		--purge) data_choice=purge ;;
		-h | --help) say "Usage: uninstall.sh [--dir <folder>] [--keep-data | --purge]"; exit 0 ;;
		*) fail 2 "Unknown option: $1" "Options: --dir <folder>, --keep-data, --purge, --help." ;;
		esac
		shift
	done
	[ -n "${HOME:-}" ] || fail 2 "HOME isn't set, so there's no default folder to look in." "Name it: --dir <folder>."
	[ -n "$install_dir" ] || install_dir="$HOME/.local/bin"
	while [ "${install_dir%/}" != "$install_dir" ] && [ "$install_dir" != / ]; do install_dir=${install_dir%/}; done
	target="$install_dir/$BINARY"
}

# Asks the installed binary, so folders set by SHORTS_DATA_DIR and the others are found, then
# adds the defaults: today's, and the application-data folders releases before 2026-12-10 used.
find_folders() {
	reported=""
	# The sed expects compact JSON with data, posts and cache in that order; anything else falls
	# back to the defaults below.
	if [ -x "$target" ]; then
		reported=$("$target" config show --json </dev/null 2>/dev/null |
			sed -n 's/.*"paths":{"data":"\([^"]*\)","posts":"\([^"]*\)","cache":"\([^"]*\)".*/\1|\2|\3/p') || reported=""
	fi
	if [ -n "$reported" ]; then
		data=${reported%%|*}
		cache=${reported##*|}
		posts=${reported#*|}
		posts=${posts%%|*}
	else
		data=${SHORTS_DATA_DIR:-$HOME/shorts-studio}
		posts=${SHORTS_POSTS_DIR:-$data/posts}
		if [ "$(uname -s)" = Darwin ]; then cache="$HOME/Library/Caches/shorts-studio"
		else cache="${XDG_CACHE_HOME:-$HOME/.cache}/shorts-studio"; fi
		cache=${SHORTS_CACHE_DIR:-$cache}
	fi
	# One per line; posts inside a data folder go with it, so they aren't listed apart.
	candidates=$(printf '%s\n' "$data" "$posts" "$HOME/shorts-studio" \
		"$HOME/Library/Application Support/shorts-studio" "${XDG_DATA_HOME:-$HOME/.local/share}/shorts-studio" | awk '!seen[$0]++')
}

remove_program() {
	if [ -f "$target" ]; then
		rm -f "$target"
		say "Removed $target"
	else
		say "No shorts-studio at $target (use --dir if you installed it elsewhere)."
	fi
	for profile in "${ZDOTDIR:-$HOME}/.zprofile" "${ZDOTDIR:-$HOME}/.zshrc" "$HOME/.bash_profile" \
		"$HOME/.bash_login" "$HOME/.profile" "$HOME/.bashrc"; do
		if [ -f "$profile" ] && grep -qF "$MARKER" "$profile"; then
			# Every other byte kept, and written back in place, so the file keeps its owner and mode.
			filtered=$(mktemp)
			grep -vF "$MARKER" "$profile" >"$filtered" || true
			cat "$filtered" >"$profile"
			rm -f "$filtered"
			say "Removed the PATH line the installer added to $profile"
		fi
	done
	fish_file="${XDG_CONFIG_HOME:-$HOME/.config}/fish/conf.d/$BINARY.fish"
	if [ -f "$fish_file" ] && grep -qF "$MARKER" "$fish_file"; then
		rm -f "$fish_file"
		say "Removed $fish_file"
	fi
}

# Only folders this tool made: named shorts-studio, inside the home folder, and not the home itself.
ours() {
	case "$1" in "$HOME" | "$HOME/") return 1 ;; "$HOME"/*) ;; *) return 1 ;; esac
	[ "${1##*/}" = shorts-studio ]
}

remove_cache() {
	[ -d "$cache" ] || return 0
	if ours "$cache"; then
		rm -rf "$cache"
		say "Removed the cache, $cache (shorts-studio makes it again if needed)"
	else
		say "Kept the cache folder you chose, $cache: delete it yourself if you want."
	fi
}

decide_data() {
	# Folders that exist, leaving out one inside another (posts inside the data folder go with it).
	folders=$(printf '%s\n' "$candidates" | while IFS= read -r folder; do
		[ -d "$folder" ] || continue
		printf '%s\n' "$candidates" | while IFS= read -r other; do
			case "$folder" in ("$other"/*) [ -d "$other" ] && echo inside ;; esac
		done | grep -q inside && continue
		printf '%s\n' "$folder"
	done)
	deletable=$(printf '%s\n' "$folders" | while IFS= read -r folder; do
		if [ -n "$folder" ] && ours "$folder"; then printf '%s\n' "$folder"; fi
	done)
	chosen=$(printf '%s\n' "$folders" | while IFS= read -r folder; do
		if [ -n "$folder" ] && ! ours "$folder"; then printf '%s\n' "$folder"; fi
	done)
	if [ -z "$deletable" ] && [ -z "$chosen" ]; then
		say "No posts or settings found."
		return
	fi
	if [ -n "$chosen" ]; then
		say "Kept folders you chose yourself (delete them yourself if you want):"
		printf '%s\n' "$chosen" | sed 's/^/  /'
	fi
	[ -n "$deletable" ] || return 0

	answer=keep
	if [ "$data_choice" = keep ]; then
		answer=keep
	elif [ "$interactive" = 1 ]; then
		trash=$(trash_kind)
		{
			say ""
			say "Also delete your shorts-studio data? Your posts, settings, brand profiles, characters and"
			say "spend ledger (its history is what your spending caps count) are in:"
			printf '%s\n' "$deletable" | while IFS= read -r folder; do say "  $folder   $(describe "$folder")"; done
			if [ "$trash" = permanent ]; then say "This deletes them permanently."; else say "They go to the $trash, where you can still get them back."; fi
		} >/dev/tty
		if [ "$data_choice" = purge ]; then
			printf 'Type delete to confirm: ' >/dev/tty
			read -r reply </dev/tty || reply=""
			[ "$reply" = delete ] && answer=delete
		else
			printf 'Delete them? [y/N] ' >/dev/tty
			read -r reply </dev/tty || reply=""
			case "$reply" in y | Y | yes | Yes) answer=delete ;; esac
		fi
	fi
	if [ "$answer" = delete ]; then
		printf '%s\n' "$deletable" | while IFS= read -r folder; do throw_away "$folder"; done
	else
		say "Kept your posts and settings in:"
		printf '%s\n' "$deletable" | sed 's/^/  /'
		say "To delete them later, run this again in your own terminal and answer yes."
	fi
}

# "<n> posts, <size>" for the prompt. A posts folder holds mine/ itself; a data folder, under posts/.
describe() {
	count=0
	[ -d "$1/mine" ] && count=$(find "$1/mine" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l | tr -d ' ')
	[ -d "$1/posts/mine" ] && count=$(find "$1/posts/mine" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l | tr -d ' ')
	size=$(du -sh "$1" 2>/dev/null | cut -f1)
	if [ "$count" = 1 ]; then noun=post; else noun=posts; fi
	printf '%s %s, %s' "$count" "$noun" "${size:-?}"
}

trash_kind() {
	if [ "$(uname -s)" = Darwin ]; then echo Trash
	elif command -v gio >/dev/null 2>&1 || command -v trash-put >/dev/null 2>&1; then echo trash
	else echo permanent; fi
}

throw_away() {
	if [ "$(uname -s)" = Darwin ]; then
		mv "$1" "$HOME/.Trash/shorts-studio $(date +%Y-%m-%d-%H%M%S)-$$" && say "Moved $1 to the Trash"
	elif command -v gio >/dev/null 2>&1 && gio trash "$1" 2>/dev/null; then
		say "Moved $1 to the trash"
	elif command -v trash-put >/dev/null 2>&1 && trash-put "$1"; then
		say "Moved $1 to the trash"
	else
		rm -rf "$1" && say "Deleted $1"
	fi
}

main "$@"
