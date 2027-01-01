# Decides whether this run of shorts-studio uses the sandbox, and sets it up when it does.
# Source it, don't run it, with `checkout` set to the checkout's folder:
#
#   checkout=/path/to/shorts-studio . scripts/dev-sandbox.sh || exit 2
#
# The sandbox keeps branch code away from the user's posts, keys and money: posts and data go to
# a scratch folder, every network service to a port that refuses connections, every key is fake,
# and Keychain lookups ask for an account that doesn't exist. It's on in a linked worktree and
# off in the main checkout; SHORTS_SANDBOX=1 or 0 says otherwise, though 0 in a worktree only
# from the user's own terminal. When it can't be sure it found every service and key, it
# refuses. bin/shorts-studio and the verify skill source it. It prints nothing on standard output, so
# --json and MCP stay clean; a mistake or a refusal goes to standard error and returns 2.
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

# Says on standard error why the sandbox won't start; the caller then returns 2. A service it missed
# would get the user's real key and money, so whenever it can't be sure, nothing runs.
shorts_sandbox_refuse() {
	printf '%s\n' "shorts-studio: nothing ran, because the sandbox can't be sure it blocks every paid service: $1" >&2
}

# Prints each line that declares a service or a key in any package's or app's source, folders inside
# it too. Tests, their helpers in a folder named `test`, and generated files are left out. One grep
# reads them all, since every command in a worktree waits for this. It fails, having said why, when
# it can't read something.
shorts_sandbox_declared() {
	# The function's own positional parameters hold the folders, so paths keep their spaces.
	set --
	# The last slash makes a `src` that is itself a link count as the folder it points at.
	for shorts_sandbox_folder in "$checkout"/packages/*/src/ "$checkout"/apps/*/src/; do
		if [ -d "$shorts_sandbox_folder" ]; then set -- "$@" "$shorts_sandbox_folder"; fi
	done
	# macOS's grep says nothing about a folder that isn't there, so that's checked here.
	if [ $# -eq 0 ]; then
		shorts_sandbox_refuse "there's no packages/*/src or apps/*/src folder in $checkout."
		return 2
	fi
	# `env` finds the real grep: agents' shells wrap it in a function that skips files git ignores.
	# macOS's grep obeys GREP_OPTIONS, which could colour the lines; this runs in a subshell, so the
	# caller keeps theirs. In the C locale, bytes that aren't valid text don't hide a line. `env` sets
	# it for grep alone: as `LC_ALL=C command grep`, the shell switches its own locale and back, and
	# Nix's Bash on macOS sometimes crashes there when LANG isn't set.
	unset GREP_OPTIONS
	shorts_sandbox_status=0
	env LC_ALL=C grep -rahF --include='*.ts' --exclude='*.test.ts' --exclude='*.generated.ts' \
		--exclude-dir=test -e 'Service = {' -e 'KeySpec = {' -- "$@" || shorts_sandbox_status=$?
	# 1 means no line matched, which the caller refuses in its own words.
	if [ "$shorts_sandbox_status" -gt 1 ]; then
		shorts_sandbox_refuse "it couldn't search the source files (grep's message is above). Make them readable, then run the command again."
		return 2
	fi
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
	# First, so that a shell that sources this keeps the Keychain hidden even when the sandbox refuses
	# below. Keychain lookups name $USER as the account (packages/manifest/src/infra/node.ts), so a key
	# this script missed finds nothing.
	export USER=shorts-sandbox
	# Branch code never asks GitHub for releases; only the installed binary does anyway.
	export SHORTS_NO_UPDATE_CHECK=1
	# Nor makes the Mac ask its owner for Touch ID: a prompt that branch code opened isn't one to answer.
	export SHORTS_NO_OWNER_PROMPT=1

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

	# Each declaration is one whole line, as Biome formats it, with its type as an annotation:
	# `const FAL: PaidService = { id: "fal", …`, or `NetworkService` for a free one, and
	# `const FAL_KEY: KeySpec = { env: "FAL_KEY", …`. Any other line is refused, never skipped. One
	# written with no such type isn't found at all: scripts/dev-sandbox.test.ts fails on it.
	shorts_sandbox_lines=$(shorts_sandbox_declared) || return 2
	shorts_sandbox_newline='
'
	shorts_sandbox_ids='' shorts_sandbox_key=''
	while IFS= read -r shorts_sandbox_line; do
		shorts_sandbox_id='' shorts_sandbox_env=''
		case "$shorts_sandbox_line" in
		'') continue ;;
		# A second brace is a key written inside the service, or another declaration: neither is read.
		*'{'*'{'*) ;;
		*': PaidService = { id: "'*'"'*'}'* | *': NetworkService = { id: "'*'"'*'}'*)
			shorts_sandbox_id=${shorts_sandbox_line#*'Service = { id: "'}
			shorts_sandbox_id=${shorts_sandbox_id%%'"'*}
			case "$shorts_sandbox_id" in *[!a-z0-9-]*) shorts_sandbox_id='' ;; esac
			;;
		*': KeySpec = { env: "'*'"'*'}'*)
			shorts_sandbox_env=${shorts_sandbox_line#*'KeySpec = { env: "'}
			shorts_sandbox_env=${shorts_sandbox_env%%'"'*}
			case "$shorts_sandbox_env" in [0-9]* | *[!A-Z0-9_]*) shorts_sandbox_env='' ;; esac
			;;
		esac
		if [ -n "$shorts_sandbox_id" ]; then
			shorts_sandbox_ids=$shorts_sandbox_ids$shorts_sandbox_id$shorts_sandbox_newline
		elif [ -n "$shorts_sandbox_env" ]; then
			# A key that is set, even to a fake value, is never looked up in the Keychain.
			export "$shorts_sandbox_env=fake-sandbox-key"
			shorts_sandbox_key=1
		else
			shorts_sandbox_refuse "it can't read this declaration, in a source file under packages/ or apps/:
  $shorts_sandbox_line
Write it on one line, as \`const NAME: PaidService = { id: \"some-name\", name: \"Some Name\", key: NAME_KEY };\` (or NetworkService, with no key, for a free one), and its key as \`const NAME_KEY: KeySpec = { env: \"NAME_KEY\", keychain: \"name-key\" };\`."
			return 2
		fi
	done <<LINES
$shorts_sandbox_lines
LINES
	if [ -z "$shorts_sandbox_ids" ] || [ -z "$shorts_sandbox_key" ]; then
		shorts_sandbox_refuse "it found no PaidService, or no KeySpec, declared under $checkout/packages and $checkout/apps, where there should be some of each."
		return 2
	fi

	# Node's fetch refuses port 9 before sending anything, so no request, paid or free, leaves the
	# machine, unless the verify skill started a local fake for that service in this sandbox. One tr
	# names every variable, a line each in the ids' order.
	if ! shorts_sandbox_names=$(printf '%s' "$shorts_sandbox_ids" | tr 'a-z-' 'A-Z_'); then
		shorts_sandbox_refuse "tr failed, so it can't name their address variables. Check that tr is on the PATH and works."
		return 2
	fi
	shorts_sandbox_names=$shorts_sandbox_names$shorts_sandbox_newline
	while [ -n "$shorts_sandbox_ids" ]; do
		shorts_sandbox_id=${shorts_sandbox_ids%%"$shorts_sandbox_newline"*}
		shorts_sandbox_ids=${shorts_sandbox_ids#*"$shorts_sandbox_newline"}
		shorts_sandbox_name=${shorts_sandbox_names%%"$shorts_sandbox_newline"*}
		shorts_sandbox_names=${shorts_sandbox_names#*"$shorts_sandbox_newline"}
		shorts_sandbox_target=$(shorts_sandbox_address "$shorts_sandbox_id" "$shorts_sandbox_dir") || shorts_sandbox_target=''
		case "$shorts_sandbox_name" in '' | *[!A-Z0-9_]*) shorts_sandbox_target='' ;; esac
		case "$shorts_sandbox_target" in
		http://127.0.0.1:*) export "SHORTS_${shorts_sandbox_name}_URL=$shorts_sandbox_target" ;;
		*)
			shorts_sandbox_refuse "it couldn't work out the address variable or the address of $shorts_sandbox_id. Check that tr is on the PATH and works."
			return 2
			;;
		esac
	done

	# The folders come last: once SHORTS_DATA_DIR names the sandbox's, sourcing this again would take
	# it for the user's real data. So a shell where the sandbox refused can source it again.
	# The cache holds the render and request slots: the sandbox's own, so branch code never takes
	# over or holds the machine's real ones. The notes and outbox folders are the sandbox's too: a
	# SHORTS_NOTES_DIR or SHORTS_OUTBOX_DIR from the user's shell would let branch code write into
	# their notes app or their synced folder. The downloads folder too: image import reads the
	# user's real Downloads by default, and their files are no branch code's business.
	mkdir -p "$shorts_sandbox_dir/data" "$shorts_sandbox_dir/posts" "$shorts_sandbox_dir/cache" \
		"$shorts_sandbox_dir/notes" "$shorts_sandbox_dir/outbox" "$shorts_sandbox_dir/downloads" || return 2
	export SHORTS_DATA_DIR="$shorts_sandbox_dir/data" SHORTS_POSTS_DIR="$shorts_sandbox_dir/posts" \
		SHORTS_CACHE_DIR="$shorts_sandbox_dir/cache" SHORTS_NOTES_DIR="$shorts_sandbox_dir/notes" \
		SHORTS_OUTBOX_DIR="$shorts_sandbox_dir/outbox" SHORTS_DOWNLOADS_DIR="$shorts_sandbox_dir/downloads"
fi

unset shorts_sandbox_own shorts_sandbox_shared shorts_sandbox_folder shorts_sandbox_status \
	shorts_sandbox_on shorts_sandbox_dir shorts_sandbox_lines shorts_sandbox_line \
	shorts_sandbox_newline shorts_sandbox_ids shorts_sandbox_id shorts_sandbox_env shorts_sandbox_key \
	shorts_sandbox_names shorts_sandbox_name shorts_sandbox_target shorts_sandbox_real \
	shorts_sandbox_named shorts_sandbox_mine shorts_sandbox_path shorts_sandbox_fake \
	shorts_sandbox_url shorts_sandbox_token shorts_sandbox_port
unset -f shorts_sandbox_in_worktree shorts_sandbox_refuse shorts_sandbox_declared \
	shorts_sandbox_resolved shorts_sandbox_address
