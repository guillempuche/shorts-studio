# Parallel stories

Builds on: nothing

## Why

The user works on several stories at once, often with one agent session per story. The pieces are partly there:

- each post has its own lock;
- the spending ledger has its own lock, so the caps hold when calls reserve at the same time;
- different posts can already run from different terminals.

What's missing:

- **Memory.** A draft render's ffmpeg peaks at several GB, and the peak grows with the number of beats. Four renders at once can run a 16 GB machine out of memory. Lowering each draft's peak is its own change, render-memory; this one limits how many run at once.
- **Requests.** Image generation runs 3 requests at a time per post, so five posts make 15 at once against the same provider.
- **Batches.** Batch commands (`--day today`) run posts one after another, even when the machine could do more.
- **A failed request.** When one beat's image fails, `image generate` interrupts the other beats while they wait for their images. Nothing is paid twice, since the next run resumes their saved requests, but images already paid for aren't saved until then. The rule for what keeps running after a failure belongs with the request limit below, so it's set in one place.
- **One post rendering twice.** `draft render` takes the post's lock only to save its result at the end. Two runs on one post can therefore write the same temporary files at once, for example when an agent retries a call that timed out.

## What Changes

- **Heavy commands hold the post's render lock for the whole run.** `draft render` and `capcut export` take the post's render lock first, then a render slot, and keep both until they finish. A second run on the same post waits. Over MCP, where clients give up after a while, a run that would wait longer than a set time returns `conflict` and names the holder, instead of hanging.
- **Render slots, per machine.** Each run of `draft render` and `capcut export` (including its full-length `draft-clean.mp4`) holds one slot for the whole command, never two:
  - `render.slots` sets how many. By default it's one per 8 GB of memory, and at least one. The memory is the container's limit when there is one, not the host's;
  - a command that finds no free slot waits, and says which posts and commands hold the slots. Over MCP the wait is bounded like the post's render lock;
  - Ctrl-C while waiting exits 130, holding nothing;
  - slots live in the machine's own cache folder (`SHORTS_CACHE_DIR` moves it), not in the data folder, because the data folder may be synced between machines (attempt-history). Each slot records its process and host. A slot whose process no longer runs on this host, or that names another host, is taken over.
- **A lock from another machine.** A post's or the ledger's lock that names another host is no longer judged by a process number on this machine: a command waits the usual bounded time, then fails `conflict` naming the host and the file to delete.
- **One request limit per provider.** Each provider has one limit on requests in flight across every post and process on the machine: `providers.<id>.parallel` in `config.json` (file only, like `models`), 3 by default. Every job of that provider shares it: making images, fetching saved requests, and transcribing.
- **A failed request stops new ones for its post.** Once one of a post's beats fails, `image generate` starts no other beat of that post. Beats already started finish and their images are saved, then the run fails with that first error, as today. It doesn't keep sending after a failure: during a provider outage, every new request would reserve money with an unknown outcome, and each would stay counted.
- **`--parallel N` for batch commands.** Commands that never ask the user anything can run on up to N posts at once (default 1). Each still takes its own locks and slots.
  - Results are reported in post order, and `--json` keeps today's shape.
  - In a batch, log lines start with the post's slug.
  - A dry run, or a spending command without `--yes`, still goes post by post, because each post's budget counts the posts before it.
  - Ctrl-C stops every running post, reports the ones that finished, and exits 130.
- **One agent per story.** The make-shorts skill says to run one agent session per story, each naming its post.

Not part of this change:

- spreading work over several machines, a background service that queues jobs, and new spending rules (concurrent reservations are already covered);
- less memory per draft: render-memory;
- commands that don't exist yet. `clip import` takes the render lock and a slot in video-beats, FAL clips share FAL's request limit in voice-music-animate, the CapCut text overlay holds the export's slot in renderer-text-layers, and shared font files are written safely in brand-look.
