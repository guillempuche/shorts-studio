#!/bin/sh
# Starts (or, with `stop`, stops) local fakes of FAL, Together, ElevenLabs and Fish Audio for one verify run, in
# $SHORTS_SANDBOX_DIR, so paid commands run for real and spend nothing. Run it in the dev shell.
# How the sandbox trusts them: docs/worktrees.md#the-sandbox.
set -eu

dir="${SHORTS_SANDBOX_DIR:-}"
if [ -z "$dir" ]; then
	echo "fake-services.sh: set SHORTS_SANDBOX_DIR to this verify run's scratch folder first." >&2
	exit 2
fi
case "$dir" in
/*) ;;
*)
	echo "fake-services.sh: SHORTS_SANDBOX_DIR is \"$dir\"; give an absolute path." >&2
	exit 2
	;;
esac
# A checkout's own .sandbox outlives the run, so fakes there would outlive it too. The path is
# resolved first, so a link to that folder is refused as well.
if [ -d "$dir" ]; then dir=$(cd "$dir" && pwd -P); fi
if [ "$(basename "$dir")" = .sandbox ] && [ -e "$(dirname "$dir")/.git" ]; then
	echo "fake-services.sh: $dir is a checkout's own sandbox; use a scratch folder for the run." >&2
	exit 2
fi

repo=$(cd "$(dirname "$0")/../../../.." && pwd -P)
mkdir -p "$dir/fakes"

if [ "${1:-}" = stop ]; then
	# Only the processes this script started, and only while they are still fakes: an id can be
	# reused once a fake has exited.
	if [ -f "$dir/fakes.pid" ]; then
		while IFS= read -r pid; do
			case "$(ps -p "$pid" -o command= 2>/dev/null || true)" in
			*-server.ts*) kill "$pid" 2>/dev/null || true ;;
			esac
		done <"$dir/fakes.pid"
	fi
	rm -rf "$dir/fakes" "$dir/fakes.pid"
	echo "fakes stopped"
	exit 0
fi

# Whether the fake named in file $1 is running and answers the token stored there.
answers() {
	[ -f "$1" ] || return 1
	[ "$(curl --noproxy "*" -s --max-time 1 "$(sed -n 1p "$1")/.well-known/shorts-fake" 2>/dev/null)" = "$(sed -n 2p "$1")" ]
}

# All the fakes start before any is waited for, since each Node start takes a while and a busy
# machine would otherwise pay for it four times over.
started=''
status=0
for id in fal together elevenlabs fish-audio; do
	file="$dir/fakes/$id.url"
	# A fake already running for this run is kept: a second one would only compete for its file.
	if answers "$file"; then
		echo "fake $id: $(head -n 1 "$file") (already running)"
		continue
	fi
	rm -f "$file"
	# Each fake lives beside its provider's tests, in whichever package that is; the first one wins.
	server=''
	for found in "$repo"/packages/*/src/test/"$id-server.ts"; do
		if [ -f "$found" ]; then
			server=$found
			break
		fi
	done
	if [ -z "$server" ]; then
		echo "fake-services.sh: there's no $id fake (packages/*/src/test/$id-server.ts); $id stays on the dead port." >&2
		status=1
		continue
	fi
	nohup node --disable-warning=ExperimentalWarning "$server" \
		--url-file "$file" >"$dir/fakes/$id.log" 2>&1 &
	echo "$!" >>"$dir/fakes.pid"
	started="$started $id:$!"
done

for entry in $started; do
	id=${entry%%:*}
	pid=${entry#*:}
	file="$dir/fakes/$id.url"
	# Up to 10 s for the fake to listen; stop waiting as soon as it has died.
	tries=0
	while [ ! -f "$file" ] && [ "$tries" -lt 100 ] && kill -0 "$pid" 2>/dev/null; do
		sleep 0.1
		tries=$((tries + 1))
	done
	if [ -f "$file" ]; then
		echo "fake $id: $(head -n 1 "$file")"
	else
		kill "$pid" 2>/dev/null || true
		echo "fake-services.sh: the $id fake didn't start (see $dir/fakes/$id.log); $id stays on the dead port." >&2
		status=1
	fi
done
exit "$status"
