# Start here (every AI agent)

This repo only serves the study hubs' recordings. Its rules, how-tos and decisions are in the hubs' repo, which is the
vault: start at [study-hubs' AGENTS.md](https://github.com/smcmurry6-source/study-hubs/blob/main/AGENTS.md), and for
recordings read [publish-recordings](https://github.com/smcmurry6-source/study-hubs/blob/main/vault/how-to/publish-recordings.md).

- Recordings arrive only as an upload branch (`claude/...` or `upload/...`) made on top of the `audio` commit, by
  study-hubs' `node tools/audio/push.mjs <hub>`. Never a pull request, never a commit on `main` (README.md says why).
- `main` holds the workflow and `tools/publish.mjs`. A change to them goes by pull request into `main`, like any change
  in study-hubs, and is merged when Sam says "merge".
- Never rewrite `audio` by hand: the Publish workflow is the only thing that writes it.
