#!/usr/bin/env node
/* The publish step (run by .github/workflows/publish.yml; README.md says why).

   The recordings live on the `audio` branch, which is always ONE commit with no parent: every publish writes a new
   orphan commit and force-pushes it, so the repo's history never holds more than the recordings on the site today
   (git keeps every file it was ever given: study-hubs reached 2.4 GB that way). Nothing else may point at old audio
   commits, so recordings never arrive by pull request: an upload is a branch (`claude/...` from a cloud session,
   `upload/...` from anywhere else) made on top of the `audio` commit it was cloned from, which this script folds in and
   then deletes.

   1. Fold in every upload branch, oldest first: a three-way merge onto today's `audio` (the upload's root commit is the
      `audio` commit it started from), the upload winning a clash. An upload that touches anything but
      hubs/<hub>/audio/<name>.mp3 or .words.json, hubs/<hub>/video/<name>.mp4, .vtt or .jpg (a hub's video, since
      2026-12-02), or hubs/<hub>/game/<name>.mp3, .webp or .json (a hub's game: its sound and pictures, since
      2026-12-23), is left alone and the run fails, naming it.
   2. Prune, from the live study hubs (SITE): a hub whose content/core.json says "audio": "off" (archived, or never
      narrated) loses its audio folder at once; a hub whose page is gone (404) for 30 days loses all of it; a recording its
      live content/audio.json doesn't name, a video file its live core.json's video.parts don't name, or a game file its
      live content/game.json doesn't name (whatever the hub's "audio" says: that is its narration), goes 14 days
      after the first night it wasn't named (time for the pull request that names a new one to merge, and for pages
      still holding an old manifest in their cache; meanwhile the live page keeps playing the file its own manifest
      names, which is why file names carry their content's hash). A hub that can't
      be read (a network error) keeps everything. A hub that isn't on the site yet, because it is being built on a branch
      of its own (AHEAD), is read from that branch until it is.
   3. Refuse a site over 950 MB (GitHub Pages stops at 1 GB); warn from 750 MB.
   4. Write the orphan commit if anything changed, force-push `audio` (with a lease), delete the folded uploads, and lay
      the site out in _site/ (the tree, an index.html and manifest.json: every file and its size) for the deploy.

   Usage: node tools/publish.mjs [--dry]   (--dry: everything but the pushes and deletes) */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DRY = process.argv.includes("--dry");
const SITE = (process.env.SITE || "https://smcmurry6-source.github.io/study-hubs/").replace(/\/?$/, "/");
const OUT = process.env.OUT || "_site";
const MB = 1024 * 1024, WARN = 750 * MB, LIMIT = 950 * MB;
const GRACE_FILE = 14, GRACE_HUB = 30;   // days
/* hubs built on a branch of their own, and where that branch's copy is read while the site has no page for them */
const AHEAD = { boards: process.env.AHEAD_BOARDS || "https://raw.githubusercontent.com/smcmurry6-source/study-hubs/claude/boards-hub/" };
const TODAY = new Date().toISOString().slice(0, 10);
const ALLOWED = /^hubs\/[a-z0-9-]{1,40}\/(audio\/[A-Za-z0-9._-]{1,120}\.(mp3|words\.json)|video\/[A-Za-z0-9._-]{1,120}\.(mp4|vtt|jpg)|game\/[A-Za-z0-9._-]{1,120}\.(mp3|webp|json))$/;

const git = (args, opts = {}) => (execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * MB, ...opts }) || "").trim();
const tryGit = (args, opts = {}) => { try { return git(args, { stdio: ["pipe", "pipe", "ignore"], ...opts }); } catch (e) { return null; } };
const note = (kind, msg) => console.log(process.env.GITHUB_ACTIONS ? `::${kind}::${msg}` : `${kind}: ${msg}`);
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
let failed = false;

/* ---------- 1. what is on the remote ---------- */
const heads = git(["ls-remote", "--heads", "origin"]).split("\n").filter(Boolean).map((l) => l.split(/\s+/)).map(([sha, ref]) => ({ sha, ref: ref.replace("refs/heads/", "") }));
const audioHead = heads.find((h) => h.ref === "audio");
const uploads = heads.filter((h) => /^(claude|upload)\//.test(h.ref));
const specs = [audioHead && "+refs/heads/audio:refs/remotes/origin/audio", ...uploads.map((u) => `+refs/heads/${u.ref}:refs/remotes/origin/${u.ref}`)].filter(Boolean);
if (specs.length) git(["fetch", "--no-tags", "origin", ...specs], { stdio: ["ignore", "pipe", "inherit"] });

let base = audioHead ? audioHead.sha : null;
let tree = base ? git(["rev-parse", base + "^{tree}"]) : git(["mktree"], { input: "" });
const startTree = tree;

/* oldest upload first, so a later one wins over an earlier one */
/* an upload is a branch that began at an audio commit (its one root commit has state.json, which every audio commit
   carries); a branch of main's (a change to this script or the workflow, made for a pull request) is not one */
const isUpload = (sha) => { const roots = git(["rev-list", "--max-parents=0", sha]).split("\n").filter(Boolean); return roots.length >= 1 && roots.every((r) => tryGit(["cat-file", "-e", r + ":state.json"]) !== null); };
const dated = uploads.filter((u) => isUpload(u.sha)).map((u) => ({ ...u, at: Number(git(["log", "-1", "--format=%ct", u.sha])) })).sort((a, b) => a.at - b.at);
const folded = [];
for (const u of dated) {
  const roots = git(["rev-list", "--max-parents=0", u.sha]).split("\n").filter(Boolean);
  if (roots.length !== 1) { note("error", `${u.ref}: ${roots.length} root commits; an upload starts from one commit of the audio branch`); failed = true; continue; }
  const from = roots[0], changed = git(["diff", "--name-only", "--no-renames", from, u.sha]).split("\n").filter(Boolean);
  const bad = changed.filter((p) => !ALLOWED.test(p));
  if (bad.length) { note("error", `${u.ref}: touches ${bad.slice(0, 5).join(", ")}${bad.length > 5 ? " ..." : ""}; an upload may only add, replace or delete hubs/<hub>/audio/<name>.mp3 and .words.json, hubs/<hub>/video/<name>.mp4, .vtt and .jpg, and hubs/<hub>/game/<name>.mp3, .webp and .json (left on the remote, not published)`); failed = true; continue; }
  /* the three-way merge: from = the audio commit the upload began at, tree = today's audio, u = the upload */
  const fromTree = git(["rev-parse", from + "^{tree}"]);
  let merged;
  if (fromTree === tree) merged = git(["rev-parse", u.sha + "^{tree}"]);
  else {
    const ours = git(["commit-tree", tree, "-m", "today"]);   // merge-tree wants commits; this one is never pushed
    merged = tryGit(["merge-tree", "--write-tree", "--no-messages", "-X", "theirs", "--merge-base", from, ours, u.sha]);
    merged = merged && merged.split("\n")[0];
  }
  if (!merged || !/^[0-9a-f]{40}$/.test(merged)) { note("error", `${u.ref}: couldn't be merged onto the audio branch (left on the remote)`); failed = true; continue; }
  tree = merged; folded.push(u);
  console.log(`folded ${u.ref}: ${changed.length} file(s)`);
}

/* ---------- 2. prune against the live hubs ---------- */
const IDX = join(process.cwd(), ".publish-index");
const env = { ...process.env, GIT_INDEX_FILE: IDX };
rmSync(IDX, { force: true });
git(["read-tree", tree], { env });
const files = () => git(["ls-files", "-s"], { env }).split("\n").filter(Boolean).map((l) => { const [meta, path] = l.split("\t"); return { path, blob: meta.split(" ")[1] }; });
let state = { unnamed: {}, missing: {} };
const stateEntry = files().find((f) => f.path === "state.json");
if (stateEntry) try { state = Object.assign(state, JSON.parse(git(["cat-file", "blob", stateEntry.blob]))); } catch (e) {}

async function get(url){
  try { const r = await fetch(url + "?t=" + Date.now(), { headers: { "cache-control": "no-cache" } }); if (r.status === 404) return { missing: true }; if (!r.ok) return { error: r.status }; return { json: await r.json() }; }
  catch (e) { return { error: e.message }; }
}
const rm = (path) => { git(["rm", "-q", "--cached", "-r", "--ignore-unmatch", "--", path], { env }); };
const hubs = [...new Set(files().map((f) => f.path.match(/^hubs\/([^/]+)\//)).filter(Boolean).map((m) => m[1]))].sort();
const unnamed = {};
for (const hub of hubs) {
  const mine = (p) => p.startsWith(`hubs/${hub}/`);
  const keep = () => Object.keys(state.unnamed).filter(mine).forEach((p) => { unnamed[p] = state.unnamed[p]; });
  let from = SITE, core = await get(`${from}hubs/${hub}/content/core.json`);
  if (core.missing && AHEAD[hub]) { from = AHEAD[hub]; core = await get(`${from}hubs/${hub}/content/core.json`); }
  if (core.error) { note("warning", `${hub}: its page couldn't be read (${core.error}); nothing pruned`); keep(); continue; }
  if (core.missing) {
    const since = state.missing[hub] || TODAY; state.missing[hub] = since; keep();
    if (days(since, TODAY) >= GRACE_HUB) { rm(`hubs/${hub}`); delete state.missing[hub]; console.log(`pruned ${hub}: its page has been gone since ${since}`); }
    else console.log(`${hub}: no page on the site since ${since} (its folder goes after ${GRACE_HUB} days)`);
    continue;
  }
  delete state.missing[hub];
  /* a hub's video (its core.json's video.parts, each a file name without its extension) is named by the hub's live
     core.json, and stays while it is named, whatever the hub's audio */
  const vnamed = new Set();
  (((core.json || {}).video || {}).parts || []).forEach((p) => { if (p && typeof p.file === "string") ["mp4", "vtt", "jpg"].forEach((x) => vnamed.add(`hubs/${hub}/video/${p.file}.${x}`)); });
  const off = core.json && core.json.audio === "off";
  if (off && files().some((f) => f.path.startsWith(`hubs/${hub}/audio/`))) { rm(`hubs/${hub}/audio`); console.log(`pruned hubs/${hub}/audio: "audio": "off"`); }
  const man = off ? { json: null } : await get(`${from}hubs/${hub}/content/audio.json`);
  if (man.error) { note("warning", `${hub}: content/audio.json couldn't be read (${man.error}); nothing pruned`); keep(); continue; }
  /* a hub's game (its content/game.json: { files: { <name>: { file, bytes } } }, a file name with its extension) */
  const game = files().some((f) => f.path.startsWith(`hubs/${hub}/game/`)) ? await get(`${from}hubs/${hub}/content/game.json`) : { json: null };
  if (game.error) { note("warning", `${hub}: content/game.json couldn't be read (${game.error}); nothing pruned`); keep(); continue; }
  const gnamed = new Set(Object.values((game.json && game.json.files) || {}).map((r) => r && r.file && `hubs/${hub}/game/${r.file}`).filter(Boolean));
  const named = new Set();
  Object.values((man.json && man.json.files) || {}).forEach((r) => { if (r && r.file) { named.add(r.file + ".mp3"); named.add(r.file + ".words.json"); } });
  /* the grace runs from the first night a file wasn't named: a new upload waiting for its pull request, or an old
     recording replaced (a page still holding the old manifest from its cache asks for it for a while) */
  for (const f of files().filter((x) => mine(x.path))) {
    if (f.path.startsWith(`hubs/${hub}/video/`) ? vnamed.has(f.path) : f.path.startsWith(`hubs/${hub}/game/`) ? gnamed.has(f.path) : named.has(f.path.split("/").pop())) continue;
    const since = state.unnamed[f.path] || TODAY;
    if (days(since, TODAY) >= GRACE_FILE) { rm(f.path); console.log(`pruned ${f.path}: not in the live manifest since ${since}`); }
    else unnamed[f.path] = since;
  }
}
const left = new Set(files().map((f) => f.path));
state.unnamed = Object.fromEntries(Object.entries(unnamed).filter(([p]) => left.has(p)).sort());
delete state.seen;
state.missing = Object.fromEntries(Object.entries(state.missing).sort());
const stateBlob = git(["hash-object", "-w", "--stdin"], { input: JSON.stringify(state, null, 1) + "\n" });
git(["update-index", "--add", "--cacheinfo", `100644,${stateBlob},state.json`], { env });
tree = git(["write-tree"], { env });
rmSync(IDX, { force: true });

/* ---------- 3. size ---------- */
const sizes = git(["ls-tree", "-r", "-l", tree]).split("\n").filter(Boolean).map((l) => { const [meta, path] = l.split("\t"); return { path, bytes: Number(meta.trim().split(/\s+/)[3]) || 0 }; });
const total = sizes.reduce((s, f) => s + f.bytes, 0);
console.log(`the site: ${(total / MB).toFixed(1)} MB in ${sizes.length} files`);
if (total > LIMIT) { note("error", `the site would be ${(total / MB).toFixed(0)} MB, over the ${LIMIT / MB} MB this repo allows (GitHub Pages stops at 1 GB); nothing pushed`); process.exit(1); }
if (total > WARN) note("warning", `the site is ${(total / MB).toFixed(0)} MB of GitHub Pages' 1 GB`);

/* ---------- 4. commit, push, lay out the site ---------- */
const changedTree = tree !== startTree;
let head = base;
if (changedTree || !base) {
  const msg = `Audio as of ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC` + (folded.length ? `\n\nFolded in: ${folded.map((u) => u.ref).join(", ")}` : "");
  head = git(["commit-tree", tree, "-m", msg], { env: { ...process.env, GIT_AUTHOR_NAME: "audio publish", GIT_AUTHOR_EMAIL: "actions@github.com", GIT_COMMITTER_NAME: "audio publish", GIT_COMMITTER_EMAIL: "actions@github.com" } });
  if (DRY) console.log(`(dry) would push audio = ${head}`);
  else git(["push", "--force", ...(base ? [`--force-with-lease=audio:${base}`] : []), "origin", `${head}:refs/heads/audio`], { stdio: "inherit" });
}
for (const u of folded) {
  if (DRY) { console.log(`(dry) would delete ${u.ref}`); continue; }
  /* only if nobody pushed to it since it was read */
  if (tryGit(["push", `--force-with-lease=${u.ref}:${u.sha}`, "origin", `:refs/heads/${u.ref}`], { stdio: "inherit" }) === null) note("warning", `${u.ref} changed while it was folded in; it stays for the next run`);
}
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
execFileSync("sh", ["-c", `git archive ${head || tree} | tar -x -C "${OUT}"`], { stdio: "inherit" });
const byHub = {};
sizes.filter((f) => f.path.startsWith("hubs/")).forEach((f) => { const h = f.path.split("/")[1]; (byHub[h] = byHub[h] || { files: 0, bytes: 0 }).files++; byHub[h].bytes += f.bytes; });
writeFileSync(join(OUT, "manifest.json"), JSON.stringify({ at: new Date().toISOString(), commit: head, bytes: total, files: Object.fromEntries(sizes.filter((f) => f.path.startsWith("hubs/")).map((f) => [f.path, f.bytes])) }) + "\n");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
writeFileSync(join(OUT, "index.html"), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Study hubs audio</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 16px;color:#222;background:#fff}td,th{padding:.2rem .8rem;text-align:left}@media (prefers-color-scheme:dark){body{color:#eee;background:#111}}</style>
<h1>Study hubs audio</h1><p>The recordings the <a href="${esc(SITE)}">study hubs</a> play. ${(total / MB).toFixed(1)} MB.</p>
<table><tr><th>Hub</th><th>Files</th><th>MB</th></tr>${Object.keys(byHub).sort().map((h) => `<tr><td>${esc(h)}</td><td>${byHub[h].files}</td><td>${(byHub[h].bytes / MB).toFixed(1)}</td></tr>`).join("") || '<tr><td colspan="3">None yet</td></tr>'}</table>\n`);
console.log(changedTree ? "published a new audio commit" : "no change to the recordings");
/* an upload that couldn't be folded in fails the workflow after the deploy (its last step), so the others still go out */
if (failed && process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, "errors=1\n", { flag: "a" });
else if (failed) process.exitCode = 1;
