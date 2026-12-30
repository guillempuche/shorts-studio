# Decides whether this run of shorts-studio uses the sandbox, and sets it up when it does.
# Source it, don't run it, with `checkout` set to the checkout's folder:
#
#   checkout=/path/to/shorts-studio . scripts/dev-sandbox.sh || exit 2
#
# The sandbox keeps branch code away from the user's posts, keys and money: posts and data go to
# a scratch folder, every network service to a port that refuses connections, every key is fake,
# and Keychain lookups ask for an account that doesn't exist. It's on in a linked worktree and
# off in the main checkout; SHORTS_SANDBOX=1 or 0 says otherwise, though 0 in a worktree only
# from the user's own terminal. bin/shorts-studio and the
# verify skill source it. It prints nothing on standard output, so --json and MCP stay clean;
# a mistake goes to standard error and returns 2.
# shellcheck disable=SC2154 # `checkout` comes from the file that sources this one.

if [ -z "${checkout:-}" ]; then
	echo "dev-sandbox.sh: set checkout to the checkout's folder before sourcing it." >&2
	return 2
fi

# True when $checkout is a linked worktree: it has a git folder of its own, besides the one every
# checkout shares. Git exports GIT_DIR and the like to its hooks, which would make it describe
# another checkout, so they're left out here.
shorts_sandbox_in_worktree() {
	shorts_sandbox_own=$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR \
		git -C "$checkout" rev-parse --absolute-git-dir 2>/dev/null) || return 1
	shorts_sandbox_shared=$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR \
		git -C "$checkout" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || return 1
	[ "$shorts_sandbox_own" != "$shorts_sandbox_shared" ]
}

# Prints each match of a grep pattern in the providers' source files, tests left out. A service
# declares itself on one line (`const FAL: PaidService = { id: "fal", …`, or `NetworkService` for a
# free one), as Biome formats it; scripts/dev-sandbox.test.ts fails if one ever stops matching.
# One grep reads them all, since every command in a worktree waits for this. A file it can't read
# is an error on standard error, and it still reads the others.
shorts_sandbox_declared() {
	# The function's own positional parameters hold grep's arguments, so paths keep their spaces.
	set -- -e "$1" --
	for shorts_sandbox_file in "$checkout"/packages/providers/src/*.ts; do
		case "$shorts_sandbox_file" in *.test.ts) continue ;; esac
		[ -f "$shorts_sandbox_file" ] && set -- "$@" "$shorts_sandbox_file"
	done
	# With no file to read, grep would wait for standard input.
	[ $# -gt 3 ] && grep -ho "$@"
	return 0
}

# Prints provider $1's address in sandbox folder $2: the verify run's fake while it answers the
# token in its file (so nothing else on that port is ever used), else the refusing port.
shorts_sandbox_address() {
	shorts_sandbox_fake="$2/fakes/$1.url"
	if [ -f "$shorts_sandbox_fake" ] && [ "$(wc -l <"$shorts_sandbox_fake" | tr -d ' ')" = 2 ]; then
		{ IFS= read -r shorts_sandbox_url && IFS= read -r shorts_sandbox_token; } <"$shorts_sandbox_fake"
		# Only a loopback URL with a port of at most 5 digits and a 32-hex-digit token; anything
		# else, even a hand-edited file, falls back to the refusing port.
		shorts_sandbox_port=${shorts_sandbox_url#http://127.0.0.1:}
		case "$shorts_sandbox_url" in http://127.0.0.1:*) ;; *) shorts_sandbox_port='' ;; esac
		case "$shorts_sandbox_port" in '' | *[!0-9]* | ??????*) shorts_sandbox_port='' ;; esac
		case "$shorts_sandbox_token" in *[!0-9a-f]*) shorts_sandbox_token='' ;; esac
		if [ -n "$shorts_sandbox_port" ] && [ ${#shorts_sandbox_token} -eq 32 ] && command -v curl >/dev/null 2>&1 &&
			[ "$(curl --noproxy "*" -s --max-time 1 "$shorts_sandbox_url/.well-known/shorts-fake" 2>/dev/null)" = "$shorts_sandbox_token" ]; then
			printf '%s' "$shorts_sandbox_url"
			return 0
		fi
	fi
	printf '%s' "http://127.0.0.1:9"
}

case "${SHORTS_SANDBOX:-}" in
1) shorts_sandbox_on=1 ;;
0)
	# Off in a worktree means branch code on the user's real posts, keys and money: their call,
	# from their own terminal, as approvals are (requireUser in
	# packages/manifest/src/application/user-decisions.ts).
	# An agent's shell sets CLAUDECODE or has no terminal.
	if shorts_sandbox_in_worktree && { [ -n "${CLAUDECODE:-}" ] || [ ! -t 0 ]; }; then
		echo "shorts-studio: SHORTS_SANDBOX=0 would run this worktree's code on the user's real posts and keys, so it works only from the user's own terminal, not an agent's shell. Work on posts in the sandbox, or ask the user." >&2
		return 2
	fi
	shorts_sandbox_on=0
	;;
'')
	if shorts_sandbox_in_worktree; then shorts_sandbox_on=1; else shorts_sandbox_on=0; fi
	;;
*)
	echo "shorts-studio: SHORTS_SANDBOX is \"$SHORTS_SANDBOX\"; set it to 1 (sandbox on) or 0 (off), or unset it." >&2
	return 2
	;;
esac

if [ "$shorts_sandbox_on" = 1 ]; then
	shorts_sandbox_dir=${SHORTS_SANDBOX_DIR:-$checkout/.sandbox}
	case "$shorts_sandbox_dir" in
	/*) ;;
	*)
		echo "shorts-studio: SHORTS_SANDBOX_DIR is \"$shorts_sandbox_dir\"; give an absolute path." >&2
		return 2
		;;
	esac

	# Never the user's real data, nor a folder holding it or inside it: otherwise any shell could
	# point the sandbox at the real posts. The real data is where the CLI looks without the
	# sandbox (resolvePaths in packages/manifest/src/infra/node.ts); symbolic links are resolved first.
	shorts_sandbox_real=${SHORTS_DATA_DIR:-$HOME/shorts-studio}
	shorts_sandbox_resolved() {
		if [ -d "$1" ]; then (cd "$1" && pwd -P); else printf '%s' "${1%/}"; fi
	}
	shorts_sandbox_mine=$(shorts_sandbox_resolved "$shorts_sandbox_dir")
	# Releases before 2026-12-10 kept the data in the OS's application-data folder, and it may still
	# hold real posts until the user moves it, so the sandbox stays away from there too.
	for shorts_sandbox_named in "$shorts_sandbox_real" "${SHORTS_POSTS_DIR:-$shorts_sandbox_real/posts}" \
		"$HOME/Library/Application Support/shorts-studio" "${XDG_DATA_HOME:-$HOME/.local/share}/shorts-studio"; do
		shorts_sandbox_path=$(shorts_sandbox_resolved "$shorts_sandbox_named")
		case "$shorts_sandbox_mine/" in "$shorts_sandbox_path/"*) shorts_sandbox_path='' ;; esac
		case "$shorts_sandbox_path/" in "$shorts_sandbox_mine/"*) shorts_sandbox_path='' ;; esac
		if [ -z "$shorts_sandbox_path" ]; then
			echo "shorts-studio: SHORTS_SANDBOX_DIR \"$shorts_sandbox_dir\" overlaps the user's real data in \"$shorts_sandbox_named\"; give a scratch folder elsewhere." >&2
			return 2
		fi
	done

	# The cache holds the render and request slots: the sandbox's own, so branch code never takes
	# over or holds the machine's real ones. The notes and outbox folders are the sandbox's too: a
	# SHORTS_NOTES_DIR or SHORTS_OUTBOX_DIR from the user's shell would let branch code write into
	# their notes app or their synced folder. The downloads folder too: image import reads the
	# user's real Downloads by default, and their files are no branch code's business.
	export SHORTS_DATA_DIR="$shorts_sandbox_dir/data" SHORTS_POSTS_DIR="$shorts_sandbox_dir/posts" \
		SHORTS_CACHE_DIR="$shorts_sandbox_dir/cache" SHORTS_NOTES_DIR="$shorts_sandbox_dir/notes" \
		SHORTS_OUTBOX_DIR="$shorts_sandbox_dir/outbox" SHORTS_DOWNLOADS_DIR="$shorts_sandbox_dir/downloads"
	# Branch code never asks GitHub for releases; only the installed binary does anyway.
	export SHORTS_NO_UPDATE_CHECK=1
	# Nor makes the Mac ask its owner for Touch ID: a prompt that branch code opened isn't one to answer.
	export SHORTS_NO_OWNER_PROMPT=1
	mkdir -p "$SHORTS_DATA_DIR" "$SHORTS_POSTS_DIR" "$SHORTS_CACHE_DIR" "$SHORTS_NOTES_DIR" \
		"$SHORTS_OUTBOX_DIR" "$SHORTS_DOWNLOADS_DIR" || return 2

	# Node's fetch refuses port 9 before sending anything, so no request, paid or free, leaves the
	# machine, unless the verify skill started a local fake for that service in this sandbox.
	for shorts_sandbox_id in $(shorts_sandbox_declared '\(Paid\|Network\)Service = { id: "[a-z0-9-]*"' | grep -o '"[a-z0-9-]*"' | tr -d '"'); do
		export "SHORTS_$(printf '%s' "$shorts_sandbox_id" | tr 'a-z-' 'A-Z_')_URL=$(shorts_sandbox_address "$shorts_sandbox_id" "$shorts_sandbox_dir")"
	done
	# A key that is set, even to a fake value, is never looked up in the Keychain.
	for shorts_sandbox_key in $(shorts_sandbox_declared 'KeySpec = { env: "[A-Z0-9_]*"' | grep -o '"[A-Z0-9_]*"' | tr -d '"'); do
		export "$shorts_sandbox_key=fake-sandbox-key"
	done
	# Keychain lookups name $USER as the account (packages/manifest/src/infra/node.ts), so a key the
	# loop above missed still finds nothing.
	export USER=shorts-sandbox
fi

unset shorts_sandbox_own shorts_sandbox_shared shorts_sandbox_file shorts_sandbox_on \
	shorts_sandbox_dir shorts_sandbox_id shorts_sandbox_key shorts_sandbox_real shorts_sandbox_named \
	shorts_sandbox_mine shorts_sandbox_path shorts_sandbox_fake shorts_sandbox_url shorts_sandbox_token \
	shorts_sandbox_port
unset -f shorts_sandbox_in_worktree shorts_sandbox_declared shorts_sandbox_resolved shorts_sandbox_address
