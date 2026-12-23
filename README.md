# study-hubs-audio

The recordings the [study hubs](https://smcmurry6-source.github.io/study-hubs/) play: each lecture's narration (As taught,
Plain English, High yield), a professor's study guide, a hub's Timmy Time episode, and since 2026-12-02 a hub's video (the
Review of Systems cram session, one file per course), and since 2026-12-23 a hub's game (Deep Pocket's music, effects and
pictures, on the boards hub). Served by GitHub Pages at
`https://smcmurry6-source.github.io/study-hubs-audio/`, the same address as the hubs, so a hub fetches a recording's
word timings (Follow along) with no cross-site setup.

**Why a second repo:** git keeps every file it was ever given. The hubs' repo reached about 2.4 GB that way, 95% of it
old mp3s, and its history can't be rewritten (it would break every pull request and link). So recordings never go in
it again ([no-narration-in-the-repo](https://github.com/smcmurry6-source/study-hubs/blob/main/vault/rules/no-narration-in-the-repo.md)),
and this repo **never keeps history**: the recordings are on the `audio` branch, which is always one commit.

## How it works

| Branch | Holds |
|---|---|
| `main` | This README, the workflow and `tools/publish.mjs`. Never a recording. |
| `audio` | The site: `hubs/<hub>/audio/<name>.<hash>.mp3` and `.words.json`, a hub's video as `hubs/<hub>/video/<name>.<hash>.mp4` with its `.vtt` captions and `.jpg` poster, a hub's game as `hubs/<hub>/game/<name>.<hash>.mp3`, `.webp` or `.json`, and `state.json` (since when a file or a hub has been unused). Always **one commit with no parent**, rewritten by every publish. |
| `claude/...`, `upload/...` | An upload: a commit on top of the `audio` commit it was cloned from. Folded into `audio` and deleted by the next publish. |

The **Publish** workflow (`.github/workflows/publish.yml`) runs when an upload asks for it, on every push to `main`
and every night (2:41 am Central). It:

1. **folds in every upload**, oldest first, the newer upload winning a clash; one that touches anything but
   `hubs/<hub>/audio/*.mp3` or `*.words.json`, `hubs/<hub>/video/*.mp4`, `*.vtt` or `*.jpg`, or `hubs/<hub>/game/*.mp3`,
   `*.webp` or `*.json`, is left alone and the run fails, naming it;
2. **prunes from the live hubs:** a hub whose `content/core.json` says `"audio": "off"` (archived, or never narrated)
   loses its audio folder that night; a hub whose page is gone for 30 days loses all of it; a recording that the hub's
   live `content/audio.json` doesn't name, a video file that its live `core.json`'s `video.parts` don't name, or a game
   file that its live `content/game.json` doesn't name, goes after 14 nights unnamed (time for the pull request that names a new one to merge, and for pages that still hold the
   old manifest in their cache). A hub built on a branch of its own (the boards hub, on `claude/boards-hub`) is read from
   that branch until its page is on the site (`AHEAD` in `tools/publish.mjs`);
3. refuses a site over 950 MB (GitHub Pages stops at 1 GB) and warns from 750 MB;
4. writes the new one-commit `audio`, deletes the uploads it folded in, and deploys the site (with `index.html`, a
   list of hubs and sizes, and `manifest.json`, every file and its size).

**File names carry their content's hash** (`L3-hy.1a2b3c4d5e.mp3`). A re-recording is a new file, so the live page
keeps playing the recording its own manifest names until the pull request with the new text and the new manifest
merges; then the old file ages out two weeks later. Text and audio never drift, even in the minutes between the two deploys.

**Never open a pull request with recordings**, and never merge `audio` into `main`: a pull request keeps a read-only ref
to its commits, which would keep old recordings in the repo for good.

## Adding or changing recordings

From a checkout of study-hubs, after recording (`python3 tools/narrate.py <hub> ...` writes to its gitignored
`hubs/<hub>/audio/`):

```bash
node tools/audio/push.mjs <hub> --wait
```

It clones `audio`, adds the hub's new recordings under their hashed names, pushes an upload branch, starts Publish,
waits for it, and writes the hub's `content/audio.json` (the manifest the engine plays from). Commit that file with the
text in the same pull request. The how-to: [publish-recordings](https://github.com/smcmurry6-source/study-hubs/blob/main/vault/how-to/publish-recordings.md).

Taking recordings off: archiving a hub (`"audio": "off"` in its `core.json`) takes its audio folder off that night; dropping a
recording from `content/audio.json`, or a hub's `video` from its `core.json` (archiving does that too), takes the files off
two weeks after that merges.

A hub's video is uploaded the same way, by study-hubs' `node tools/cram-video/publish.mjs`, as an upload branch that
adds `hubs/<hub>/video/` files; the hub's `core.json` names them in `video.parts`.

A hub's game is uploaded by study-hubs' `node tools/pocket/push.mjs`, as an upload branch that adds `hubs/<hub>/game/`
files; the hub's `content/game.json` names them, and one it stops naming goes two weeks later. `"audio": "off"` is about
narration, so it leaves a game alone.

## One-time setup (Sam, 2026-12-01)

1. **Settings → General → Danger Zone → Change visibility → Make public** (GitHub Pages on a free account needs a
   public repo; nothing here is private: the recordings are the hubs' own narration).
2. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
3. **Actions → Publish → Run workflow** (or ask a session to): the first run creates the `audio` branch and the site.
