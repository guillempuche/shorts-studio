# Getting started

How to set up a machine to run shorts-studio, and how to connect Claude Code, Codex or OpenCode to it.

## Install

Pick one option from the [README's install table](../README.md#install). Nix is the easiest on macOS and Linux: it brings every tool below. With the binary, install FFmpeg yourself, then run `shorts-studio doctor`: each fix it prints is for your operating system.

### Updates

The installed binary checks for a new release once a day, in the background, so no command waits for it, and keeps the answer in the [cache folder](#keys-and-folders). When one is out, a command that succeeds in your terminal ends with two lines naming it and the install command that updates it; you see them at most once a day. `doctor` reports it too, so an agent learns of it there. Nothing is shown with `--json`, in a pipe, under `mcp serve` or in CI, and Nix and source runs never check. To turn it off, set `SHORTS_NO_UPDATE_CHECK=1`.

### FFmpeg

shorts-studio renders with FFmpeg. Captions drawn with ASS (`render.text: "ass"`, the default) need an FFmpeg built with libass (`ffmpeg -filters` lists `subtitles`), and importing HDR video (most iPhone footage) needs `zscale`. Many builds lack both, Homebrew's plain `ffmpeg` included. iPhone photos (HEIC) need a recent FFmpeg, except on macOS, which reads them itself; an older one says so, and how to save the photo as a JPEG.

- **macOS:** `brew install ffmpeg-full`. Homebrew keeps that formula off PATH, so name it in `config.json`: `{ "tools": { "ffmpeg": "/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg" } }`. `doctor` prints the exact path once it's installed.
- **Debian and Ubuntu:** `sudo apt install ffmpeg` has both.
- **Windows:** `winget install Gyan.FFmpeg`, then open a new terminal.
- **Other Linux:** your distribution's FFmpeg, if `ffmpeg -filters` lists `subtitles` and `zscale`.

`tools.ffmpeg` (or `SHORTS_TOOLS_FFMPEG`) names the FFmpeg to run, as an absolute path; the `ffprobe` and `ffplay` in the same folder come with it, and `tools.ffprobe` names another ffprobe. Unset, shorts-studio runs the ones on PATH. `doctor` names the program it ran and where it came from, and lists the PATH it searched when it found none.

An FFmpeg without libass still works when Takumi draws the text (`render.text: "takumi"`): `doctor` then only warns. Takumi wraps lines differently from ASS, so pick one for a brand and keep it.

## From source

`nix develop` gives you Node 26, ffmpeg-full and OpenSpec. With direnv, `.envrc` enters that shell when you `cd` into the folder and puts `bin/` on your PATH. Then run `pnpm install` and use `bin/shorts-studio`. Outside the Nix shell, an older corepack may fail to start pnpm 12.

## Keys and folders

1. Set `TOGETHER_API_KEY` and `FAL_KEY` (see [providers](providers.md#keys)). A key is read from the environment first, then from the OS's own key store, which is read on every call, so a running MCP server sees a key added there without a restart:
   - **bash or zsh:** `export FAL_KEY=…` in your shell profile; fish: `set -gx FAL_KEY …`.
   - **macOS Keychain:** `security add-generic-password -U -a "$USER" -s fal-key -w`, which asks for the key. Each key's entry name is in [providers](providers.md#keys).
   - **PowerShell:** `$env:FAL_KEY = "…"` for one session, or `[Environment]::SetEnvironmentVariable("FAL_KEY", "…", "User")` to keep it (then open a new terminal).
   - **Windows Credential Manager:** `cmdkey /generic:fal-key /user:shorts-studio /pass`, which asks for the key. The target is the same name as the Keychain entry.
2. By default, everything you make and set lives in one folder, `shorts-studio` in your home folder. To choose another place, set `SHORTS_DATA_DIR` (or only `SHORTS_POSTS_DIR` for the posts) in your shell profile.
3. `shorts-studio doctor` should end with `Ready.`

| What                                                                                            | Where by default                                                                                                     | Moved by               |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Settings (`config.json`, `brand.json`, `brands/`), fonts, layouts, characters, the spend ledger | `~/shorts-studio` (`%USERPROFILE%\shorts-studio` on Windows)                                                         | `SHORTS_DATA_DIR`      |
| Posts                                                                                           | `~/shorts-studio/posts`                                                                                              | `SHORTS_POSTS_DIR`     |
| This machine's own files: render slots, font copies, previews                                   | macOS `~/Library/Caches/shorts-studio`, Linux `~/.cache/shorts-studio`, Windows `%LOCALAPPDATA%\shorts-studio\cache` | `SHORTS_CACHE_DIR`     |
| Downloads `image import` looks in for Midjourney's pictures (only read)                         | `~/Downloads`; on Linux the desktop's own download folder (`XDG_DOWNLOAD_DIR`)                                       | `SHORTS_DOWNLOADS_DIR` |

The `shorts-studio` folder is yours, like a photo library: it shows in Finder and Explorer, and one git repository can keep all of it ([below](#keeping-your-data-in-git)). The cache can be deleted at any time; shorts-studio makes it again.

## Windows

The install line in the [README](../README.md#install) puts `shorts-studio.exe` in `%LOCALAPPDATA%\Programs\shorts-studio` and on your user PATH. Open a new terminal afterwards: a terminal only sees PATH changes made before it opened.

- **FFmpeg:** install it as [FFmpeg](#ffmpeg) says; `scoop install ffmpeg` gets the same Gyan build. Open a new terminal again, then run `shorts-studio doctor`. The first render with captions can take a minute while ffmpeg builds its font cache.
- **Keys:** in Credential Manager or an environment variable, as [Keys and folders](#keys-and-folders) shows. A variable set with `[Environment]::SetEnvironmentVariable` reaches only programs started afterwards, so restart Claude Desktop too; a key in Credential Manager needs no restart.
- **Claude Desktop:** add the server to `%APPDATA%\Claude\claude_desktop_config.json` with the full path to the `.exe`, since an app started from the Start menu may not have your PATH. [Other tools](#other-tools) shows the rest of the entry.

  ```json
  {
    "mcpServers": {
      "shorts-studio": {
        "command": "C:\\Users\\<you>\\AppData\\Local\\Programs\\shorts-studio\\shorts-studio.exe",
        "args": ["mcp", "serve"]
      }
    }
  }
  ```

- **Claude Code:** `claude mcp add shorts-studio -- "$env:LOCALAPPDATA\Programs\shorts-studio\shorts-studio.exe" mcp serve` in PowerShell.
- **JSON on the command line:** Windows PowerShell 5.1 drops the double quotes inside an argument, so `copy set --copy '{"instagram":…}'` arrives broken there. Write the JSON to a file and pass `--from copy.json` (`beat set` and `carousel set` take `--from` too), or use PowerShell 7.3 or later.
- **Approving:** `script approve` and `post review` run only where shorts-studio sees a terminal. Windows Terminal, PowerShell, Command Prompt and the VS Code terminal count. Git Bash's default window (mintty) doesn't, so there the command refuses as if an agent ran it: use one of the others, or start it with `winpty shorts-studio …`.

## Keeping your data in git

Each post keeps a record of every image it was given (`history.jsonl`), and the data folder keeps what was spent (`ledger.jsonl`). Both are only ever added to, so a private git repository keeps them, your settings and each post's text files safe and the same on every machine you work from. Images, audio and video are too large for git: back them up to object storage instead.

Posts live in `<data folder>/posts` unless `SHORTS_POSTS_DIR` puts them elsewhere. One repository in the data folder then holds both; a posts folder outside it needs a repository of its own, with the same two files below.

In the repository's folder, add a `.gitattributes` that merges the two logs line by line, so lines added on two machines don't conflict. The names have no leading `/`, so they match in every post's folder:

```gitattributes
ledger.jsonl merge=union
history.jsonl merge=union
```

And a `.gitignore` that leaves out media, lock files (each names the machine that holds it) and files a write was cut off in:

```gitignore
images/
audio/
clips/
capcut/
previews/
carousel/
covers/
*.mp4
*.lock
*.tmp
```

`post.json` isn't merged line by line: it changes on every command, so work on a post on one machine at a time, and pull before you start. A line a union merge repeats counts once in both logs.

To back up the media, [rclone](https://rclone.org) copies them to any object storage, such as Cloudflare R2. With a remote called `r2` set up by `rclone config`:

```bash
rclone copy "<data folder>" r2:<bucket>/shorts-studio --include "**/images/**" --include "**/audio/**" --include "**/clips/**" --include "**/carousel/**" --include "**/covers/**" --include "**/*.mp4"
```

Run the same command with the two places swapped to bring them back on another machine. Nothing runs it for you yet. Rendered carousel slides are PNGs of 3–5 MB each, so a carousel for both platforms adds about 150 MB to a post; on a machine without them, `post show` gives the carousel's status from `post.json` and asks to render the slides again.

## Settings

Two optional files in the data folder hold your settings: `config.json` (providers, spending caps, captions, downloads) and `brand.json` (the style added to every image prompt, and the look: fonts, colours, text size and layouts, see [Fonts and the look](#fonts-and-the-look)). Start each with a `$schema` line, and your editor completes and checks them:

```json
{
  "$schema": "https://raw.githubusercontent.com/guillempuche/shorts-studio/main/schemas/config.schema.json",
  "caps": { "dailyUsd": 5, "monthlyUsd": 100, "postUsd": 2 },
  "image": { "provider": "fal", "model": "flux-schnell" }
}
```

Any setting can also come from the environment, which wins over the file: `SHORTS_` and the setting's path in capitals, such as `SHORTS_IMAGE_MODEL=flux-dev` or `SHORTS_CAPS_DAILY_USD=10`. brand.json's settings use `SHORTS_BRAND_`, such as `SHORTS_BRAND_IMAGE_PROMPT_SUFFIX`. A command's flags win over both. `doctor` names any setting it can't read, and any key or `SHORTS_*` variable that names no setting, with the closest one (`caps.daily` → `caps.dailyUsd`). The built-in defaults apply until you fix it, and nothing is spent meanwhile. `budget show` says where each cap was set. A running MCP server keeps the settings and environment it started with, so restart it after a fix; a key added to the macOS Keychain needs no restart.

### Fonts and the look

Text is drawn in Inter, with colour emoji, until `brand.json` says otherwise; no font is looked up on your system. To use your own, add its files, then name the family in `brand.json`'s `look`:

```bash
shorts-studio font add --file ~/Downloads/Lora-Bold.ttf
```

```bash
shorts-studio font add --google "Lora" --weights 400,700
```

```json
{
  "$schema": "https://raw.githubusercontent.com/guillempuche/shorts-studio/main/schemas/brand.schema.json",
  "look": {
    "fonts": { "captions": "Lora", "titles": "Lora" },
    "colours": { "accent": "#ffcc00" },
    "textSize": 84,
    "captionLayout": "bold-outline",
    "coverLayout": "cover-hook"
  }
}
```

Fonts go in the data folder's `fonts/`, as static `.ttf` or `.otf` files, so they travel with the data. `font list` shows them, `doctor` fails when the look names a family with no file, and `layout list` shows the layouts there are; `captionLayout` picks the captions' and `coverLayout` the covers'. Captions need a bold weight; the boxed caption layout needs `render.text: "takumi"`.

### Several brands

When you make posts for more than one brand, keep them in one data folder, with one ledger and one set of caps. Each brand other than `brand.json` is a profile: `brands/<name>/brand.json`, with the same settings and the same `$schema` line as `brand.json`. A name is lowercase letters, digits and dashes; `default` is taken, since it means `brand.json`. Fonts and layouts stay shared in `fonts/` and `layouts/`, and each profile's `look` names the ones it uses.

```text
<data>/brand.json             the default brand
<data>/brands/north/brand.json
<data>/brands/south/brand.json
```

Create a post for one with `post create --post <slug> --brand north`. The post records it in `post.json`, and every later command on that post draws, prompts and speaks with north, whatever `SHORTS_BRAND_*` variables your shell has set: those change `brand.json` only. A post made without `--brand` uses `brand.json`, as posts did before profiles, and a post never changes brand. `brand list` shows the brands, their fonts and colours and how many posts each has; `voice add --brand north` saves a voice in north's library; `budget show --by brand` splits today's and this month's spending by brand; `doctor` checks every profile's file and look. A profile is read on every command, so a running MCP server sees a change to one without a restart. If a profile's file goes missing, `post show` still shows its posts, and every other command on them stops until you put the file back.

### Choosing a mode

`mode` in `config.json` says how you work, and every post you create records it, so a later change never changes an older post. `post create --mode` sets it for one post, to play for a day. A mode changes the words you see, a few defaults and the next step `post show` suggests; it never changes an approval, a spending cap or a dry run.

- **`creator`** (the default): the daily loop for a brand, from script to CapCut, copy, covers and stats, as before modes.
- **`storyteller`**: for someone who has never edited a video and talks only to an agent. `post show` and the review page name moments and motion in plain words ("the opening", "slow zoom in"); the agent offers two or three looks for the opening before the script is approved (`world offer`, spent under the post's caps, dry run first) and you pick one on the review page or with `world pick` in your own terminal; each beat carries on from the picture before it; and your approved draft is the finished video. The agent follows the storyteller skill.
- **`explorer`**: for trying looks and models. Before the draft, `post show` suggests trying other models or worlds beside each beat's image (`image generate --try`).

```json
{ "mode": "storyteller" }
```

`post fork --from <slug> --post <new>` makes a new post from another's story in any mode: the same audio, captions, beats and seeds, and copies of its images at no cost. `--world <name>` draws it in another look. A fork carries none of your decisions: its script waits for your approval, and it has its own per-post cap.

A beat can carry on from the one before (`beat set --beat 4 --continues true`): the picture of the beat before goes with its request, so people, place and light carry over. You approve the link, not the picture. Making a beat again then makes every beat after it that carries on from it, one at a time, up to one showing a picture you imported, and the dry run counts them all.

### Worlds

A world is a named look for a post's pictures, apart from its brand: `worlds/<name>.json` in the data folder, which any brand can use ([world schema](../schemas/world.schema.json)). It holds a style line, added to every prompt before the brand's own style; an avoid list, sent as the model's negative prompt where its models-list entry names one (`negativePrompt`, [providers](providers.md)), as a "Leave out: …" sentence where the model reads exclusions, and otherwise not at all, since most models draw what a prompt names (write what the images show in the style instead); a preferred image model; up to 4 reference pictures in `worlds/<name>/`; and 1 to 3 test scenes.

```text
<data>/worlds/dusk.json        {"style": "warm dusk light, film grain", "avoid": ["text", "logos"]}
<data>/worlds/dusk/            its reference pictures
```

Make one with `world add --name dusk --style "…"` (every field is a flag; `--from-example soft-daylight`, `dusk-film` or `still-dream` starts from one the CLI ships), from an image you kept with `world from --post <slug> --beat N --name dusk`, or several from a Markdown table with `world import --file notes.md`. `world list`, `world show` and `world check` read them, and `doctor` names a broken one: `world add --name dusk --repair show` says what a repair would change, and names the command that saves it, which keeps the broken file beside it. `world sample --name dusk,dream --dry-run`, then without `--dry-run`, draws each world's test scenes into `worlds/<name>/samples/`, counted in the ledger as `worlds/<name>`, under the same caps as a post. `--scene 0` draws only that scene of each world: scenes are numbered from 0, as in the results.

A post takes its world when it's created: `post create --world dusk`, else the brand's `defaultWorld`, so a later default never changes it. `beat set --beat 5 --world dream` gives one beat its own. The script approval covers each beat's world and its world's pictures: moving a beat to another world, or adding, changing or removing a world's picture, needs the user's `script approve` again. Editing a world's style, avoid list or model doesn't, and never makes the images already paid for again: `post show` names the beats made with the older text, and `image generate --beat N --reroll` makes them in the new one. `image generate --try --world dusk,dream` makes one image per world beside a beat's current one, `attempt report --by world` counts which get kept, and `post report --world dusk` lists the posts that use one.

Two settings decide how much runs at once on this machine, across every terminal and agent session. `render.slots` is how many drafts, CapCut exports and clip conversions run at once: by default as many as the machine's memory and cores allow, at least one; `doctor` shows the number and which limit set it, and the [config schema](../schemas/config.schema.json) the rule. `providers.<id>.parallel` is how many requests one provider gets at once, 3 by default ([providers](providers.md#requests-at-once)). Both are set in `config.json`, and `providers` only there:

```json
{ "render": { "slots": 2 }, "providers": { "fal": { "parallel": 2 } } }
```

The render and request slots live in the machine's cache folder, not the data folder, since the data folder may be synced between machines. `SHORTS_CACHE_DIR` moves it.

## Watching and posting from your phone

Posts stay on the machine that makes them. Don't put the posts or data folder in Dropbox, OneDrive or iCloud Drive to reach them from your phone: post locks and the spend ledger aren't safe to share that way (see [Keeping your data in git](#keeping-your-data-in-git)). `doctor` warns when either folder is inside iCloud Drive (Desktop and Documents too, while iCloud syncs them), Dropbox, OneDrive or Google Drive. Give shorts-studio an outbox instead: a folder of its own that only receives copies of what you need on the phone. Create the folder inside your synced one, and name it in `config.json`, or in `SHORTS_OUTBOX_DIR`:

```json
{ "outbox": { "dir": "/Users/<you>/Dropbox/shorts-outbox" } }
```

- `review/<slug>/draft.mp4` is each draft waiting for your review. It goes once you've reviewed it.
- `ready/<slug>/` is what's approved to post: `video.mp4` (the final video once `post finalize` records one), `copy.md` to paste, `cover-<platform>.png` and each approved carousel's slides in `carousel-<platform>/`. It goes when the post is archived.

The commands that change those keep them in step, and `outbox sync --post <slug>` does it on demand, for posts made before you set the folder. A copy that fails never stops the command: its result warns and names `outbox sync`. Files appear whole, under their own name only once complete, and shorts-studio only replaces or removes files it wrote, so anything you add there stays. Deleting the outbox loses nothing. `doctor` checks the folder exists and can be written, and warns when it's inside the posts or data folder.

Your review is still a command in your own terminal: from the phone, open an SSH session to the machine from an SSH app and run `shorts-studio post review --post <slug> --decision approve`. An SSH session is a terminal of your own, so the decision stays yours.

## Downloading saved reels

`source download` uses your own yt-dlp. Install it with `brew install yt-dlp` on macOS, `pipx install yt-dlp` on Linux (pip refuses system-wide installs on most systems now) or `winget install yt-dlp.yt-dlp` on Windows, and keep it up to date the same way (`brew upgrade`, `pipx upgrade`, `winget upgrade`), because Instagram and TikTok break old versions. `doctor` warns when it's more than 60 days old. Instagram needs your login. yt-dlp can read it from your browser, but only if you turn that on in `<data>/config.json`:

```json
{ "download": { "cookiesFromBrowser": "chrome" } }
```

Want a video like one you saw? Send your agent the link and say what you liked: the look, the music, the pace or the words. It makes something new, and nothing is downloaded. To use that very sound, add it in the app when you post, or save the video and tell the agent where the file is. A video over someone else's sound comes with a warning, since an app may mute it.

In a terminal, for one reel or TikTok, `source download --url <url> --post <slug>` downloads it and makes it the post's audio, in place of `source import`. It counts as someone else's audio (`--origin others`) unless you say `--origin mine` or `ai`. A link to several videos brings the first.

Put a collection's post URLs in `<posts>/saved/<name>/urls.txt`, one per line. To get them, open the collection in the browser, scroll to the end, and copy the links from the developer console. Then run `source download --collection <name>` and `source transcribe --collection <name>`.

You are responsible for following each platform's terms when you download and reuse other people's content.

## Reviewing on the page

Your decisions (approving a script, reviewing a draft, picking attempts, reviewing slides) are yours alone. You make them in your own terminal, or on the review page, where you confirm your choices with Touch ID, your Mac's password or a passkey. The agent opens the page for you whenever a decision is yours and the page can take it, but it can't decide there. Over SSH it names only your terminal, since the page opens only on the computer that serves it.

**Each day,** the agent runs `review serve --day today` (or you do; `--post <slug>` and `--in-stage <stage>` pick posts too) and sends you the address it prints: `http://localhost:<port>/<token>/`. Open it in a browser on this machine, or in the Claude app's browser pane.

**On a Mac there's nothing to set up.** Read the script, tick **Approve**, press **Approve with Touch ID or password**, and touch the sensor. macOS shows a small window that says what you're about to record, such as "shorts-studio is trying to record your approval of the script of “Bakery”". With several choices, the page lists them first and the Mac asks once for all of them. Then go back to your chat and say it's done. If you only edited the script, its hook or a prompt, tick **Approve** too: saving an edit doesn't approve it.

- **If you didn't just press the page's button, press Cancel.** A program on your Mac can make that window appear, but only you can answer it. An open review page warns you when something else asks.
- Only your Mac's own window asks for the password. Never type it on the page or in a chat.
- With shorts-studio from Nix or from source, the window says "osascript" instead of "shorts-studio".
- `shorts-studio doctor` says whether the page can ask, and why not. It can't over SSH, or when your account has no login password. `SHORTS_NO_OWNER_PROMPT=1` turns it off.

**With a passkey instead** (Windows, Linux, or if you prefer one), enrol it once per machine and browser, in your own terminal, one the agent doesn't type in:

```bash
shorts-studio review passkey add
```

Your browser opens a page. Create the passkey there; then your terminal asks you, in the same dialog your decisions use, to keep it. From then on only a passkey confirms, also on a Mac, and the page must be open at `localhost` in a browser that has it. Some password managers can't save passkeys for `localhost`: the page then says what to do. `review passkey list` shows the passkeys enrolled, and `review passkey remove --id <id>` drops one.

The page shows each post as one card, the posts waiting on you first: what waits, the draft playing beside a board of its beats, and your decisions at the end. Each beat on the board has its picture, its words, **Play from here**, and its image prompt while the script waits or a note box once there's a draft; a note is saved as soon as you press Enter, on that beat. Pause the draft and press <kbd>N</kbd> to jump to the note box of the beat on screen (a switch at the top turns the key off). Beats' image attempts sit side by side, and each slide has a note box too. Posts with nothing waiting fold to one line; open one to see it. Choose, edit a prompt, the script or the hook, then confirm. A message says what was recorded, or why nothing was: it stays until you dismiss it when something is left for you to do, and closes by itself when not. Nothing is recorded without your touch or password.

When nothing can confirm on the page (no passkey on a computer that can't ask, or a passkey this browser or address can't use), it gives the terminal commands that record the same choices. While the page is served, a desktop notification tells you when new decisions wait. To keep the page to notes, set `{ "review": { "pageDecisions": false } }` in `config.json`.

The agent hears of your choices through `review wait` (over MCP, `review_wait`), so it can carry on as soon as you confirm.

What this guards against: an agent using shorts-studio's commands, MCP tools or the page, or driving a browser without your fingerprint, PIN or password, can't record a decision. An agent that controls your own browser could change what the page lists before you touch your passkey, though not what your Mac's window says; the receipt and `post show` (each decision says whether it came from the terminal or the page) show what was recorded.

Beside the draft, the page shows what `draft check` finds, and each card has the terminal commands under **Prefer the terminal?**, except where your Mac confirms.

When the agent renders again, the page loads the new draft at the moment you'd paused on, and a choice made on the old one is taken back, so you look before you choose again; text you typed stays. With `--day` or `--in-stage`, posts that reach the selection later show up too.

To note a moment, pause and press <kbd>N</kbd>. The note records the frame, the beat on screen and the draft it was taken on. Notes on slides go under each slide. Every note waits in `post.json` for your review:

- `post review` lists the draft's notes before it records anything, then takes them in. A note taken on an earlier draft is kept and marked as such.
- `carousel review` does the same with that platform's slide notes.
- `post review --note-at "0:12 too dark;0:20.5 cut sooner"` takes notes from the terminal instead.

Ctrl-C stops the page. Anyone who has the address can add notes on this machine, so keep it to yourself; recording a decision takes your touch, password or passkey.

## Agents

To build several changes at once, give each its own worktree and agent session: [Working in worktrees](worktrees.md).

### Claude Code

- **MCP server:** in a clone, `.mcp.json` registers it. With an installed binary, point your client at `shorts-studio mcp serve`, by its absolute path ([Other tools](#other-tools) has an example). Claude Code asks you once to approve the project's server. The server runs on your machine over stdio, so there is nothing to sign in to. Keys come from your environment or the Keychain. Paid tools (image generation and transcription) ask before every call, and approvals are denied (set in `.claude/settings.json`).
- **Cloudflare MCP:** `.mcp.json`, `.codex/config.toml` and `opencode.jsonc` also list Cloudflare's MCP server, for the R2 bucket that backs up posts. You only need it if you back up to R2. Sign in once per machine (`/mcp` in Claude Code, `codex mcp login cloudflare` in Codex, `opencode mcp auth cloudflare` in OpenCode) and pick the account.
- **Skills:** `.claude/skills/` loads with the project. It is a copy of `.agents/skills/`. `commit`, `pr`, `test-bdd` and `plan-ship` come from the `ai-standards` plugin marketplace, which `.claude/settings.json` registers. They turn on once you trust the folder.

### Codex

- Open the repository in Codex and mark it as trusted. Only then does Codex read `.codex/config.toml`, which sets up the MCP servers and plugins.
- Run `codex plugin marketplace upgrade` to get `test-bdd`, `commit`, `pr` and `plan-ship`. If it finds no Git marketplaces, run `codex plugin marketplace add guillempuche/ai-standards` once.
- Skills load from `.agents/skills/`.

### OpenCode

- OpenCode reads `opencode.jsonc` by itself, with nothing to trust: the same permissions as `.claude/settings.json` (key files never opened by the read tool, approvals refused, paid steps and releases ask first) and the MCP servers. Written for OpenCode 1.x; 2.x still reads it.
- A client such as T3 Code adds its own rules after the repository's, and its Full access allows everything. On OpenCode 2.x the plugin puts the repository's back (`scripts/opencode-rules.ts`): approvals stay refused and paid steps still ask, in every mode. OpenCode 1.x has no way to do that, so don't use a mode that allows everything there.
- On OpenCode 2.x, the [`auto-rules`](https://github.com/guillempuche/ai-standards/tree/main/opencode/plugins/auto-rules) plugin lets everyday calls run, such as tests, edits and commits, and asks before what is hard to undo, such as pushing to `main` or deleting a folder. Without it, T3 Code's Auto asks about everything and the terminal about almost nothing. Paid steps, releases and your decisions stay as `opencode.jsonc` says. OpenCode downloads it by itself; to update it, change its commit in `opencode.jsonc`.
- If you have a TypeSafe or OpenRouter login in OpenCode, the shell commands that would run go there first, and a model called Jev can add a question. It hides the secrets it recognises, and never sends files or edits. Without such a login nothing is sent.
- When OpenCode asks before a paid step or a release, answer **Once**. **Always** allows every command that starts with the same word, `bin/shorts-studio` included, refusals too, until OpenCode restarts. The CLI still refuses your decisions in OpenCode's shells, which set `OPENCODE=1` and have no terminal.
- The shorts-studio MCP server starts from the checkout you open OpenCode in, so in a worktree it runs that worktree's code in its sandbox. It gets the PATH OpenCode started with, so start OpenCode inside `nix develop` (or direnv) when your own Node isn't 26.
- On OpenCode 1.x, `.opencode/plugins/shorts-studio.ts` also does what Claude Code's session hook does: it runs `scripts/worktree-hook.sh` when OpenCode opens, tells the agent its lines before each turn, and puts the project's Node 26 and tools on the agent's shell `PATH` ([Working in worktrees](worktrees.md#what-happens-when-a-session-opens)). OpenCode installs the plugin's own packages into `.opencode/node_modules/`, which it keeps out of git. On 2.x it doesn't yet: in a worktree, run `sh scripts/worktree-hook.sh session-start` yourself.
- Skills load from `.agents/skills/` and `.claude/skills/`, so each may be listed twice; both copies are the same. For `test-bdd`, `commit`, `pr` and `plan-ship`, run `npx skills add guillempuche/ai-standards --skill <name>` outside the repository: OpenCode has no plugin marketplace.

### Other tools

Point any MCP client at `bin/shorts-studio mcp serve` (or the installed binary), using its absolute path, over stdio. An app such as Claude Desktop starts the server with a short PATH that may hold no FFmpeg, so name it in `env`, or in `tools.ffmpeg` in `config.json`. Keys go in `env` too, unless they're in the macOS Keychain or Windows Credential Manager:

```json
{
  "mcpServers": {
    "shorts-studio": {
      "command": "/Users/<you>/.local/bin/shorts-studio",
      "args": ["mcp", "serve"],
      "env": { "SHORTS_TOOLS_FFMPEG": "/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg" }
    }
  }
}
```

`config_check` from the client shows the PATH the server got, and which FFmpeg it found. The server also publishes the `make-shorts`, `story-direction` and `storyteller` skills, through the MCP Skills extension and as resources at `skill://shorts-studio/<name>/SKILL.md`, so a client without the repository can follow the daily loop. To get the ai-standards skills, run `npx skills add guillempuche/ai-standards --skill <name>` outside the repository.
