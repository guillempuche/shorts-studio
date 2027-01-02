#!/bin/sh
# Makes the sample media every flow walks on, into $SANDBOX/media (run sandbox.sh first).
# Invented media only: never the user's recordings, footage or images.
#
#   tone.wav    8 s, 440 Hz: audio for a post
#   clicks.wav  8 s of clicks at 120 BPM: a known tempo for beat finding
#   video.mp4   8 s, 1080x1920, 30 fps, with a frame counter: a clip with known frames
#   image.png   1080x1920 test picture: an imported image
#
# With `clips`, also phone-like videos for clip import in $SANDBOX/media/clips, each 3 s with
# sound unless named otherwise: portrait, sixty (60 fps), variable (variable frame rate), turned
# (stored landscape, shown portrait), landscape, small (720x1280), short (1 s), silent (no
# sound), hlg and pq (HDR); and no-zscale/ffmpeg, an ffmpeg whose filter list hides zscale, as
# Homebrew's default build lacks it, to put first on PATH. With `clips-4k`, also long-4k.mp4:
# 10 minutes of 3840x2160, which takes a few minutes to make.
#
# With `slides`, also photos for carousel slides in $SANDBOX/media/slides: portrait.jpg
# (1080x1920), small.jpg (720x1280), turned.jpg (stored 1920x1080 with EXIF orientation 6, as a
# phone saves a portrait photo) and cut.jpg (a JPEG cut off after its first third).
#
# With `photos`, also a person's own photos in $SANDBOX/media/photos, each with a circle in the
# middle and a red, a green, a blue and a yellow edge (left, right, top, bottom): wide.jpg (4032x3024),
# tall.jpg (1170x2532), square.jpg (2000x2000), tiny.jpg (120x90), turned.jpg (stored 4032x3024 with
# EXIF orientation 6) and, on macOS, phone.heic (the same, made by sips); and one-tile/ffmpeg, an
# ffmpeg that gives a HEIC's first 512x512 tile, to put first on PATH.
#
# A change that needs another kind of file adds it here, so every flow uses the same files.

set -eu
out="${SANDBOX:?source sandbox.sh first}/media"
mkdir -p "$out"
quiet="-hide_banner -loglevel error -y"

# turn_quarter <stored> <turned>: a copy of a JPEG with EXIF orientation 6, as a phone saves one.
turn_quarter() {
	node -e '
		const fs = require("node:fs");
		const [stored, turned] = process.argv.slice(1);
		const jpeg = fs.readFileSync(stored);
		const tiff = Buffer.from([0x4d,0x4d,0,0x2a,0,0,0,8,0,1,0x01,0x12,0,3,0,0,0,1,0,6,0,0,0,0,0,0]);
		const body = Buffer.concat([Buffer.from("Exif\0\0", "binary"), tiff]);
		const app1 = Buffer.concat([Buffer.from([0xff,0xe1,(body.length+2)>>8,(body.length+2)&255]), body]);
		fs.writeFileSync(turned, Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]));
	' "$1" "$2"
}

ffmpeg $quiet -f lavfi -i "sine=frequency=440:duration=8" "$out/tone.wav"
# Long enough for over 24 beats: a preview's sheets of beats.
ffmpeg $quiet -f lavfi -i "sine=frequency=440:duration=70" "$out/long.wav"
# Past the platforms' length limits (PLATFORM_LENGTH): YouTube's and Instagram's 180 s, TikTok's 600 s.
ffmpeg $quiet -f lavfi -i "sine=frequency=440:duration=200" "$out/over-180.wav"
ffmpeg $quiet -f lavfi -i "sine=frequency=440:duration=620" "$out/over-600.wav"
ffmpeg $quiet -f lavfi -i "aevalsrc='if(lt(mod(t,0.5),0.01),sin(2*PI*1000*t),0)':d=8" "$out/clicks.wav"
ffmpeg $quiet -f lavfi -i "testsrc2=size=1080x1920:rate=30:duration=8" \
	-vf "drawtext=text='%{frame_num}':fontsize=120:x=40:y=40:fontcolor=white:box=1:boxcolor=black" \
	-pix_fmt yuv420p "$out/video.mp4"
ffmpeg $quiet -f lavfi -i "testsrc2=size=1080x1920" -frames:v 1 "$out/image.png"

# A 3 s clip with sound: clip <name> <size> <rate> [filter [ffmpeg output options...]]
clip() {
	name=$1 size=$2 rate=$3 filter=${4:-null}
	shift 3
	[ $# -gt 0 ] && shift
	ffmpeg $quiet -f lavfi -i "testsrc2=size=$size:rate=$rate:duration=3" \
		-f lavfi -i "sine=frequency=330:duration=3" -vf "$filter" "$@" -c:a aac -shortest \
		"$out/clips/$name.mp4"
}

# 10-bit HEVC, wide gamut, with the transfer $2: arib-std-b67 (HLG) or smpte2084 (PQ). SDR white
# lands at 100 nits. crf 16, since x265's default blurs the bars and smears the colours to look at.
hdr() {
	clip "$1" 1920x1080 60 \
		"zscale=tin=bt709:t=$2:pin=bt709:p=bt2020:min=bt709:m=bt2020nc:r=tv:npl=100,format=yuv420p10le" \
		-c:v libx265 -crf 16 -x265-params "log-level=error:colorprim=bt2020:transfer=$2:colormatrix=bt2020nc" \
		-color_primaries bt2020 -color_trc "$2" -colorspace bt2020nc
}

# An ffmpeg that runs the real one, except that its filter list leaves zscale out.
no_zscale() {
	real=$(command -v ffmpeg)
	{
		echo '#!/bin/sh'
		echo 'case " $* " in'
		echo "*\" -filters \"*) \"$real\" \"\$@\" | grep -v ' zscale ' ;;"
		echo "*) exec \"$real\" \"\$@\" ;;"
		echo 'esac'
	} >"$out/clips/no-zscale/ffmpeg"
	chmod +x "$out/clips/no-zscale/ffmpeg"
}

case "${1:-}" in
clips | clips-4k)
	mkdir -p "$out/clips/no-zscale"
	clip portrait 1080x1920 30
	clip sixty 1080x1920 60
	# A phone's variable rate: every 7th frame dropped, and the rest a few ms off the grid, on a
	# 1/90000 time base, since on the encoder's default 1/60 the jitter rounds away.
	clip variable 1080x1920 60 "select='not(eq(mod(n\\,7)\\,3))',settb=1/90000,setpts='PTS+0.004*sin(N)/TB'" \
		-fps_mode vfr -enc_time_base 1/90000 -video_track_timescale 90000
	clip landscape 1920x1080 30
	clip small 720x1280 30
	clip stored 1920x1080 30
	ffmpeg $quiet -display_rotation 90 -i "$out/clips/stored.mp4" -c copy "$out/clips/turned.mp4"
	rm "$out/clips/stored.mp4"
	ffmpeg $quiet -f lavfi -i "testsrc2=size=1080x1920:rate=30:duration=1" "$out/clips/short.mp4"
	ffmpeg $quiet -f lavfi -i "testsrc2=size=1080x1920:rate=30:duration=3" "$out/clips/silent.mp4"
	hdr hlg arib-std-b67
	hdr pq smpte2084
	no_zscale
	;;
photos)
	mkdir -p "$out/photos/one-tile"
	# A grey picture with a white circle and an edge of its own colour on each side.
	photo() {
		ffmpeg $quiet -f lavfi -i "color=c=gray:s=$2x$3" -frames:v 1 -q:v 2 -vf "\
drawbox=x=0:y=0:w=iw:h=ih/12:c=blue:t=fill,drawbox=x=0:y=ih-ih/12:w=iw:h=ih/12:c=yellow:t=fill,\
drawbox=x=0:y=0:w=iw/12:h=ih:c=red:t=fill,drawbox=x=iw-iw/12:y=0:w=iw/12:h=ih:c=green:t=fill,\
format=gbrp,geq=r='if(lt(hypot(X-W/2,Y-H/2),min(W,H)/5),255,r(X,Y))':g='if(lt(hypot(X-W/2,Y-H/2),min(W,H)/5),255,g(X,Y))':b='if(lt(hypot(X-W/2,Y-H/2),min(W,H)/5),255,b(X,Y))'" "$1"
	}
	photo "$out/photos/wide.jpg" 4032 3024
	photo "$out/photos/tall.jpg" 1170 2532
	photo "$out/photos/square.jpg" 2000 2000
	photo "$out/photos/tiny.jpg" 120 90
	turn_quarter "$out/photos/wide.jpg" "$out/photos/turned.jpg"
	if command -v sips >/dev/null; then
		sips -s format heic "$out/photos/turned.jpg" --out "$out/photos/phone.heic" >/dev/null
	fi
	real=$(command -v ffmpeg)
	ln -sf "$(command -v ffprobe)" "$out/photos/one-tile/ffprobe"
	# Each HEIC on the command line becomes a 512x512 picture, as an ffmpeg that joins no tiles gives.
	cat >"$out/photos/one-tile/ffmpeg" <<-EOF
		#!/bin/sh
		case "\$*" in
		*.heic*) for last; do :; done; exec "$real" $quiet -f lavfi -i color=c=gray:s=512x512 -frames:v 1 "\$last" ;;
		*) exec "$real" "\$@" ;;
		esac
	EOF
	chmod +x "$out/photos/one-tile/ffmpeg"
	;;
slides)
	mkdir -p "$out/slides"
	ffmpeg $quiet -f lavfi -i "testsrc2=size=1080x1920" -frames:v 1 -q:v 2 "$out/slides/portrait.jpg"
	ffmpeg $quiet -f lavfi -i "testsrc2=size=720x1280" -frames:v 1 -q:v 2 "$out/slides/small.jpg"
	# A phone photo stored landscape with EXIF orientation 6: shown portrait, 1080x1920.
	ffmpeg $quiet -f lavfi -i "testsrc2=size=1920x1080" -frames:v 1 -q:v 2 "$out/slides/stored.jpg"
	turn_quarter "$out/slides/stored.jpg" "$out/slides/turned.jpg"
	rm "$out/slides/stored.jpg"
	# The first third of a JPEG: a download cut short.
	head -c "$(($(wc -c <"$out/slides/portrait.jpg") / 3))" "$out/slides/portrait.jpg" >"$out/slides/cut.jpg"
	;;
esac
if [ "${1:-}" = clips-4k ]; then
	ffmpeg $quiet -f lavfi -i "testsrc2=size=3840x2160:rate=30:duration=600" \
		-c:v libx264 -preset ultrafast -crf 40 "$out/clips/long-4k.mp4"
fi

ls -1 "$out"
