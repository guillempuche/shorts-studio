#!/bin/sh
# Renders a draft with the Nix package and no network: flake.nix's `offline-render` check runs it
# inside the Nix build sandbox, which has no network and nothing outside the package's closure
# (no /etc/fonts, no /usr). It proves Takumi's native file, the fonts and ffmpeg with libass all
# ship with the package:
#
#   nix build .#checks.x86_64-linux.offline-render -L
#
# A scratch post gets an invented tone and a flat grey card, so any pixel far from grey in the
# hook's first seconds is text. The draft is rendered with render.text `ass`, then `takumi`.
# It fails when a render fails or leaves no draft, when no text was drawn, or when anything the
# CLI starts tries to reach the network (strace watches every connect and send).
# Needs on PATH: shorts-studio's package as $SHORTS_STUDIO, ffmpeg, strace and jq.

set -eu

cli="${SHORTS_STUDIO:?set SHORTS_STUDIO to the package's bin/shorts-studio}"
work="${TMPDIR:-/tmp}/offline-render"
rm -rf "$work"
mkdir -p "$work/media" "$work/trace" "$work/home"
quiet="-hide_banner -loglevel error -y"

fail() {
	echo "offline-render: $*" >&2
	exit 1
}

# Guards the check itself: with the Nix sandbox off, the build could reach the network.
interfaces=$(tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d ' ' | sort | tr '\n' ' ')
[ "$interfaces" = "lo " ] || fail "expected only the loopback interface, found: $interfaces"

ffmpeg $quiet -f lavfi -i "sine=frequency=440:duration=4" "$work/media/tone.wav"
ffmpeg $quiet -f lavfi -i "color=c=gray:size=1080x1920" -frames:v 1 "$work/media/card.png"

# Runs the CLI with only the environment it's given here, no PATH included, so ffmpeg comes from
# the package's own wrapper. Paid providers point at a closed port, as in scripts/smoke-binary.ts.
calls=0
shorts() {
	calls=$((calls + 1))
	strace -f -qq -e signal=none -e trace=connect,sendto,sendmsg,sendmmsg \
		-o "$work/trace/$calls" \
		env -i HOME="$work/home" TMPDIR="$work" TZ=UTC \
		SHORTS_DATA_DIR="$work/data" SHORTS_POSTS_DIR="$work/posts" \
		SHORTS_FAL_URL=http://127.0.0.1:1 SHORTS_TOGETHER_URL=http://127.0.0.1:1 \
		SHORTS_RENDER_TEXT="${render_text:-ass}" \
		"$cli" "$@" --json >"$work/out.json" ||
		fail "shorts-studio $* failed: $(cat "$work/out.json")"
}

shorts post create --post offline
slug=$(jq -r .result.slug "$work/out.json")
post="$work/posts/mine/$slug"
shorts source import --post "$slug" --file "$work/media/tone.wav" --origin mine --kind music
shorts script set --post "$slug" --text "A tone over a grey card." --hook "Rendered with no network"
shorts beat plan --post "$slug"
for beat in $(jq -r '.result.beats[].index' "$work/out.json"); do
	shorts image import --post "$slug" --beat "$beat" --file "$work/media/card.png"
done

for render_text in ass takumi; do
	shorts draft render --post "$slug" --force
	[ -s "$post/draft.mp4" ] || fail "$render_text: no draft.mp4"
	drawn=$(jq -r .draft.look.text "$post/post.json")
	[ "$drawn" = "$render_text" ] || fail "$render_text: the draft records render.text $drawn"
	# The darkest and brightest luma in a frame where the hook shows; the card alone is flat.
	range=$(ffmpeg -hide_banner -ss 0.5 -i "$post/draft.mp4" -frames:v 1 \
		-vf signalstats,metadata=print -f null - 2>&1 |
		sed -n 's/.*lavfi\.signalstats\.Y\(MIN\|MAX\)=\([0-9]*\).*/\2/p' | head -n 2 | tr '\n' ' ')
	set -- $range
	[ $# -eq 2 ] && [ $(($2 - $1)) -ge 100 ] ||
		fail "$render_text: no text drawn in the hook's frame (luma range: ${range:-none})"
	echo "offline-render: $render_text drew the hook (luma $1–$2)"
done

# Any connect or send to an IPv4 or IPv6 address, from the CLI or a process it started.
if grep -h -E 'AF_INET6?' "$work"/trace/*; then
	fail "a command tried to reach the network (above)"
fi
echo "offline-render: $calls commands, no network"
