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
# A change that needs another kind of file adds it here, so every flow uses the same files.

set -eu
out="${SANDBOX:?source sandbox.sh first}/media"
mkdir -p "$out"
quiet="-hide_banner -loglevel error -y"

ffmpeg $quiet -f lavfi -i "sine=frequency=440:duration=8" "$out/tone.wav"
# Long enough for over 24 beats: a preview's sheets of beats.
ffmpeg $quiet -f lavfi -i "sine=frequency=440:duration=70" "$out/long.wav"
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
esac
if [ "${1:-}" = clips-4k ]; then
	ffmpeg $quiet -f lavfi -i "testsrc2=size=3840x2160:rate=30:duration=600" \
		-c:v libx264 -preset ultrafast -crf 40 "$out/clips/long-4k.mp4"
fi

ls -1 "$out"
