#!/usr/bin/env node
// myrepo — publish a project to GitHub with a live, in-browser Pages site,
// conforming to the 42.uk theme and spec. Zero dependencies: Node 18+ (uses
// the built-in global fetch), git, and the authenticated `gh` CLI.
//
//   node publish.mjs --name my-app --desc "One-line description"
//   node publish.mjs --name my-app --dry-run        # preview, touch nothing
//
// Publishing to a PUBLIC repo is outward-facing. The SKILL.md protocol
// requires the governor to CONFIRM with the user first (repo name, visibility,
// what will be pushed). --dry-run previews safely.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { gitCalls, gitEnv, isEnvTemplate, machinePathPattern, newFindings, publishableFiles, scanFiles, scanHistory, scanIndex, scanText } from "./scan.mjs";

const MYREPO_VERSION = "1.4.0";
const TAGLINE = "RELAX. IT'S ALREADY OVER.";
const VERSIONS_URL = "https://raw.githubusercontent.com/marroccofella/skills/main/versions.json";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let externalCommandCalls = 0;

const VERSION_RE = /^\d+(\.\d+){0,3}$/;
function isNewerVersion(a, b) {
  if (!VERSION_RE.test(a) || !VERSION_RE.test(b)) return false;
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const x = pa[i] || 0, y = pb[i] || 0; if (x !== y) return x > y; }
  return false;
}
// Cached-daily, fail-silent. Format-validated before caching or printing so a
// compromised versions.json cannot inject anything. Disable with NO_UPDATE_CHECK.
async function checkForUpdate(current) {
  const off = (process.env.NO_UPDATE_CHECK ?? "").toLowerCase();
  if (off !== "" && off !== "0" && off !== "false") return null;
  const cacheFile = path.join(os.homedir(), ".myrepo", "update-check"); // per user, not a shared temp folder
  const isSymlink = () => { try { return fs.lstatSync(cacheFile).isSymbolicLink(); } catch { return false; } };
  try { const lst = fs.lstatSync(cacheFile); if (!lst.isSymbolicLink() && Date.now() - lst.mtimeMs < 864e5) { const c = fs.readFileSync(cacheFile, "utf8").trim(); return VERSION_RE.test(c) && isNewerVersion(c, current) ? c : null; } } catch {}
  try {
    const res = await fetch(VERSIONS_URL, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return null;
    const latest = String((await res.json())?.myrepo ?? "");
    if (!VERSION_RE.test(latest)) return null;
    if (!isSymlink()) { try { fs.mkdirSync(path.dirname(cacheFile), { recursive: true, mode: 0o700 }); fs.writeFileSync(cacheFile, latest, { mode: 0o600 }); } catch {} }
    return isNewerVersion(latest, current) ? latest : null;
  } catch { return null; }
}
// Owner-only audit trail of everything published: which myrepo version pushed
// what, when, where, and what the scan found. Lives outside any repo.
function recordPublish(entry) {
  try {
    const dir = path.join(os.homedir(), ".myrepo");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(dir, 0o700); } catch {}
    const logPath = path.join(dir, "publishes.jsonl");
    const fresh = !fs.existsSync(logPath);
    fs.appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), myrepo_version: MYREPO_VERSION, ...entry }) + "\n", { mode: 0o600 });
    if (fresh) { try { fs.chmodSync(logPath, 0o600); } catch {} }
    return logPath;
  } catch { return null; }
}

function parseArgs(argv) {
  const o = { dir: ".", private: false, dryRun: false, selfTest: false, pages: true, forceDocs: false, allowPaths: false, title: null, name: null, desc: "", coAuthor: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    // An option is never taken as another option's value: `--desc --dry-run` must not publish for real.
    const next = () => { if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) throw new Error(`Missing value for ${a}`); return argv[++i]; };
    if (a === "--dir") o.dir = next();
    else if (a === "--name") o.name = next();
    else if (a === "--desc") o.desc = next();
    else if (a === "--title") o.title = next();
    else if (a === "--co-author") o.coAuthor = next();
    else if (a === "--private") o.private = true;
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--no-pages") o.pages = false;
    else if (a === "--force-docs") o.forceDocs = true;
    else if (a === "--allow-paths") o.allowPaths = true;
    else if (a === "--self-test") o.selfTest = true;
    else if (a === "--version") { process.stdout.write(`myrepo ${MYREPO_VERSION}\n`); process.exit(0); }
    else if (a === "--help" || a === "-h") { process.stdout.write(usage()); process.exit(0); }
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (o.selfTest) return o;
  if (!o.name) throw new Error("--name <repo> is required (e.g. --name my-app)");
  if (!/^(?![-.]+$)(?!.*\.git$)[A-Za-z0-9._][A-Za-z0-9._-]{0,99}$/i.test(o.name)) throw new Error(`--name must be a valid repo name, got "${o.name}"`);
  if (o.private) o.pages = false; // Pages on a private repo needs a paid plan; keep it simple and safe.
  return o;
}

function usage() {
  return `myrepo — publish a project to GitHub with a live Pages site (42.uk themed)

  --name <repo>       Repository name (required)
  --desc <text>       One-line repository description
  --title <text>      Human title for scaffolded docs (default: derived from name)
  --dir <path>        Project directory to publish (default: current)
  --private           Create a private repo (no Pages; default is public)
  --no-pages          Do not enable GitHub Pages
  --dry-run           Preview every step, create/push nothing
  --force-docs        Overwrite existing README/LICENSE with the themed template
                      (never a licence under another name or in package.json)
  --allow-paths       Publish despite local paths (NOT recommended); secrets still refuse
  --co-author <text>  Add a Co-authored-by line to the commit ("Name <email>")
  --self-test         Test privacy and secret gates offline; never call GitHub
  --version | --help
`;
}

function run(cmd, args, opts = {}) {
  externalCommandCalls += 1;
  const r = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  return { code: r.status, out: (r.stdout || "").trim(), err: (r.stderr || "").trim(), error: r.error };
}
function log(step, msg) { process.stderr.write(`  ${step} ${msg}\n`); }
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

function runSelfTest() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "myrepo-self-test-"));
  const commandsBefore = externalCommandCalls + gitCalls();
  let networkCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (..._args) => {
    networkCalls += 1;
    throw new Error("Network access is forbidden during myrepo self-test");
  };
  let serial = 0;
  const fixture = (files) => {
    const dir = path.join(root, String(serial += 1));
    for (const [relative, contents] of Object.entries(files)) {
      const target = path.join(dir, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents);
    }
    const found = scanFiles(dir, Object.keys(files), newFindings());
    return { secrets: [...found.secrets], paths: [...found.paths], errors: [...found.errors] };
  };
  const clean = (r) => !r.secrets.length && !r.paths.length && !r.errors.length;
  // Made-up values, assembled here so that no scanner mistakes this file for a leak.
  const value = "v7Zq4mN8" + "rT2xK6pLw3Yb", label = "SERVICE_TOK" + "EN", login = "pass" + "word";
  const keyBlock = (kind) => `-----BEGIN ${kind}PRIVATE ` + "KEY-----\nfixture\n";
  const secret = (file, contents) => fixture({ [file]: contents }).secrets.length > 0;
  const leaks = (text) => fixture({ "README.md": text }).paths.length === 1;
  let tests;
  try {
    const both = fixture({ "a.js": "// C:\\Users\\" + `actual-test-user\\x\nconst ${label} = "${value}";\n` });
    tests = {
      clean_fixture_passes: clean(fixture({ "index.html": "<title>offline safety probe</title>" })),
      secret_file_fails_closed: fixture({ ".env": "SAFE_FIXTURE=true" }).secrets.includes(".env"),
      inline_credential_fails_closed: secret("config.txt", `${label}='${value}'`),
      private_key_fails_closed: secret("notes.txt", keyBlock("")),
      encrypted_private_key_fails_closed: secret("notes.txt", keyBlock("ENCRYPTED ")),
      unquoted_credential_fails_closed: secret("config.yml", `${login}: ${value}\n`),
      provider_token_fails_closed: secret("a.js", `const x = "${"gh" + "p_"}${value}${value}";`),
      url_password_fails_closed: secret("a.js", `connect("postgres://app:${value}@db.internal/x")`),
      any_text_file_type_is_scanned: ["a.ps1", "a.tf", "a.php", "a.csv", "a.unknown"].every((file) => secret(file, `${label} = "${value}"`)),
      utf16_is_scanned: secret("a.json", Buffer.from(`\ufeff{"${label}": "${value}"}`, "utf16le")),
      local_user_path_fails_closed: leaks("Do not publish C:\\Users\\" + "actual-test-user-4729\\private"),
      placeholder_prefix_is_not_a_placeholder: leaks("see C:\\Users\\" + "yousef\\x") && leaks("see /home/" + "username2/x"),
      path_never_hides_a_credential: both.paths.length === 1 && both.secrets.length === 1,
      generated_credential_values_are_not_secrets: clean(fixture({ "app.js": "const sessionToken = crypto.randomBytes(24).toString('hex');" })),
      documented_path_placeholders_are_safe: clean(fixture({ "README.md": "Examples: C:\\Users\\... and /home/user/project" })),
      env_template_is_publishable: clean(fixture({ ".env.example": `API_TOK${"EN"}=your-value-here\n` })),
      zero_external_commands: externalCommandCalls + gitCalls() === commandsBefore,
      zero_network_calls: networkCalls === 0,
    };
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(root, { recursive: true, force: true });
  }
  const passed = Object.values(tests).every(Boolean);
  process.stdout.write(`${JSON.stringify({ passed, myrepo_version: MYREPO_VERSION, mode: "offline", tests }, null, 2)}\n`);
  if (!passed) process.exitCode = 1;
}

function humanTitle(name) { return name.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()); }

function scaffolds(o, login, hasIndex) {
  const title = o.title || humanTitle(o.name);
  const pagesUrl = `https://${login}.github.io/${o.name}/`;
  const live = o.pages ? `\n**Live — runs in your browser:** [${pagesUrl}](${pagesUrl})\n` : "";
  const readme = `# ◆ ${title}

${o.desc || "A project from the 42.uk Library."}
${live}
## Run it

${hasIndex ? `Open [\`index.html\`](index.html)${o.pages ? ` or just visit the [live page](${pagesUrl})` : ""} — it is self-contained and runs in any modern browser.` : "See the source in this repository."}

## About

Part of the [42.uk](https://42.uk) universe. No accounts, no trackers, no third-party services unless stated. MIT licensed.

*${TAGLINE}*
`;
  const year = new Date().getFullYear();
  const license = `MIT License

Copyright (c) ${year} ${login}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
  const landing = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(o.desc || title)}">
<style>
:root{--bg:#080a0a;--accent:#00ff99}
body{background:#080a0a;color:#e6ffe6;font:15px/1.6 ui-monospace,Consolas,monospace;max-width:680px;margin:0 auto;padding:60px 20px}
h1{font-size:24px}h1 span{color:var(--accent)}a{color:#8ef0c6}p{color:#9be29b}.dim{color:#5c6f60;font-size:12px}
</style></head><body>
<h1><span>◆</span> ${esc(title)}</h1>
<p>${esc(o.desc || "A project from the 42.uk Library.")}</p>
<p class="dim">Part of the <a href="https://42.uk">42.uk</a> universe. ${TAGLINE}</p>
</body></html>`;
  // .gitignore keeps node_modules, secrets, and OS cruft out of a public repo.
  const gitignore = `node_modules/\n.env\n.env.*\n*.pem\n*.key\n*.pfx\n*.p12\n.npmrc\n.netrc\nid_rsa\nid_ed25519\n.DS_Store\nThumbs.db\n*.log\n`;
  return { readme, license, landing, gitignore };
}

function refuse(code, message) { process.stderr.write(`\n  ✗ ${message}\n`); process.exit(code); }

// Ends the run if anything found may not be published. --allow-paths waives local paths and nothing
// else: credentials, secret files and anything unreadable always stop a publish.
function enforce(found, allowPaths, stage) {
  const list = (items) => [...items].slice(0, 8).map((item) => `\n      ${item}`).join("") + (items.size > 8 ? `\n      …and ${items.size - 8} more` : "");
  const inHistory = [...found.secrets, ...found.paths].some((item) => /^(?:history: |commit message )/.test(item));
  const remedy = inHistory ? "\n  Past commits are published even if the file is gone now. Rewrite history (git filter-repo) or publish a fresh copy without the .git folder." : "";
  const where = stage ? ` (${stage})` : "";
  for (const note of found.notes) log("⚠", note);
  found.notes.clear();
  if (found.secrets.size) refuse(2, `Refusing to publish — secrets found, never waivable${where}:${list(found.secrets)}\n  Remove them, or add the file to .gitignore if it was never committed. Replace any credential that has already been shared.${remedy}`);
  if (found.errors.size) refuse(2, `Refusing to publish — some content could not be checked, and may contain secrets${where}:${list(found.errors)}`);
  if (found.paths.size && !allowPaths) refuse(2, `Refusing to publish — local paths found (would leak your machine)${where}:${list(found.paths)}\n  Fix these, or re-run with --allow-paths if intentional.${remedy}`);
}

async function main() {
  let o;
  try { o = parseArgs(process.argv.slice(2)); }
  catch (e) { process.stderr.write(`${e.message}\n\n${usage()}`); process.exit(1); }

  if (o.selfTest) {
    runSelfTest();
    return;
  }

  const dir = path.resolve(o.dir);
  if (!fs.existsSync(dir)) { process.stderr.write(`Project dir not found: ${dir}\n`); process.exit(1); }
  const git = (args) => run("git", ["-c", `safe.directory=${dir.replaceAll("\\", "/")}`, ...args], { cwd: dir, env: gitEnv() });
  const hasGit = fs.existsSync(path.join(dir, ".git"));
  // Refuse if the dir is already inside another repo — otherwise git add -A
  // would operate on that parent tree, publishing far more than intended.
  if (!hasGit && git(["rev-parse", "--is-inside-work-tree"]).out === "true") refuse(1, `${dir} is inside an existing git repository. Publish from the project root, or move it out first.`);

  const auth = run("gh", ["api", "user", "-q", ".login"]);
  if (auth.code !== 0 || !auth.out) { process.stderr.write("gh is not authenticated. Run: gh auth login\n"); process.exit(1); }
  const login = auth.out;
  log("◆", `myrepo ${MYREPO_VERSION} — publishing "${o.name}" as ${login}/${o.name}${o.private ? " (private)" : " (public)"}`);

  const hasIndex = fs.existsSync(path.join(dir, "index.html"));
  const { readme, license, landing, gitignore } = scaffolds(o, login, hasIndex);

  // Resolve the destination before scanning history. Existing repositories
  // already have public history; only commits that would be pushed need a
  // second history scan.
  const view = run("gh", ["repo", "view", `${login}/${o.name}`, "--json", "visibility,defaultBranchRef"]);
  const exists = view.code === 0;
  let defaultBranch = "main", remoteEmpty = false;
  let pagesConfiguration = null;
  if (exists) {
    let meta = {}; try { meta = JSON.parse(view.out); } catch {}
    const visibility = String(meta.visibility).toLowerCase(), wanted = o.private ? "private" : "public";
    if (visibility !== wanted) {
      refuse(3, `${login}/${o.name} already exists and is ${["private", "public", "internal"].includes(visibility) ? visibility.toUpperCase() : "of unknown visibility"}, but you asked for ${wanted}.\n  Refusing to push into a repo whose visibility differs from your intent — resolve this first.`);
    }
    remoteEmpty = !meta.defaultBranchRef?.name;
    defaultBranch = meta.defaultBranchRef?.name || "main";
    if (!hasGit && !remoteEmpty) refuse(2, `${login}/${o.name} already has commits, but ${dir} is not a clone of it. Clone it and publish from there.`);
  } else if (!/could not resolve to a repository|not found|404/i.test(view.err)) {
    refuse(1, `Could not tell whether ${login}/${o.name} exists (${(view.err || "no answer from gh").slice(0, 120)}). Try again.`);
  } else if (hasGit && git(["remote", "get-url", "origin"]).code === 0) {
    // gh would create the repository and only then fail to add its remote.
    refuse(1, `This project already has a remote named "origin", and ${login}/${o.name} does not exist yet.\n  Rename or remove that remote first (git remote rename origin upstream).`);
  }
  if (exists && o.pages) {
    const pages = run("gh", ["api", `repos/${login}/${o.name}/pages`]);
    if (pages.code === 0) { try { pagesConfiguration = JSON.parse(pages.out); } catch {} }
  }
  const configuredPagesPath = pagesConfiguration?.source?.path || (exists && fs.existsSync(path.join(dir, "docs", "index.html")) ? "/docs" : "/");
  const pagesRoot = configuredPagesPath.replace(/^\/+|\/+$/g, "") || ".";
  const hasPageIndex = o.pages && fs.existsSync(path.join(dir, pagesRoot, "index.html"));

  // First pass, before anything is written: the files git would add, the text
  // myrepo would generate, and the history that would be pushed.
  const machine = machinePathPattern(dir);
  const found = newFindings(), cleared = new Set();
  const listed = publishableFiles(dir);
  if (listed.error) refuse(2, `Could not list the files git would publish (${listed.error}). Refusing to publish unchecked content.`);
  scanFiles(dir, listed.files, found, machine);
  scanText("repository description or title", `${o.desc}\n${o.title || ""}`, found, machine);
  scanText("(generated README)", readme, found, machine);
  scanText("(generated landing)", landing, found, machine);

  // New repositories publish all local history. For an existing repository,
  // its old history is already public; scan only the fast-forward commits
  // that this invocation would add, while refusing a missing/diverged base.
  let revisions = ["--all"];
  let authors = new Set();
  if (hasGit) {
    if (exists && !remoteEmpty) {
      const remoteSha = run("gh", ["api", `repos/${login}/${o.name}/commits/${defaultBranch}`, "--jq", ".sha"]).out;
      if (!/^[0-9a-f]{40}$/i.test(remoteSha)) refuse(2, `Could not resolve the published ${defaultBranch} revision. Refusing an unverified history scan.`);
      if (git(["cat-file", "-e", `${remoteSha}^{commit}`]).code !== 0 || git(["merge-base", "--is-ancestor", remoteSha, "HEAD"]).code !== 0) {
        refuse(2, `Local HEAD is not a verified fast-forward of published ${defaultBranch}. Fetch/reconcile it before publishing.`);
      }
      revisions = [`${remoteSha}..HEAD`];
    }
    authors = scanHistory(dir, revisions, found, machine, cleared).authors;
  }
  enforce(found, o.allowPaths);
  if (found.paths.size) log("⚠", `${found.paths.size} local path(s) present but --allow-paths given; publishing anyway: ${[...found.paths].slice(0, 3).join("; ")}`);
  log("✓", `privacy + secrets scan clean (${listed.files.length} file${listed.files.length === 1 ? "" : "s"}${hasGit ? " + outgoing git history and commit messages" : ""})`);
  const ownEmail = git(["config", "user.email"]).out;
  if (ownEmail) authors.add(ownEmail);
  const personal = [...authors].filter((email) => !/noreply/i.test(email));
  if (personal.length) log("⚠", `these commit e-mail addresses are published with the history: ${personal.slice(0, 5).join(", ")}${personal.length > 5 ? ` and ${personal.length - 5} more` : ""}`);

  if (!hasPageIndex && o.pages) log("⚠", `no index.html in ${configuredPagesPath} — a themed landing page will be scaffolded so Pages has something to serve`);

  const plan = [], generated = [];
  // Never write through a symlink — a crafted project could point a scaffold
  // target, or the folder holding it, outside the repo. Refuse rather than follow it.
  const refuseLinks = (f) => {
    const parts = path.normalize(f).split(path.sep).filter((part) => part && part !== ".");
    for (let i = 1; i <= parts.length; i++) {
      let lst = null; try { lst = fs.lstatSync(path.join(dir, ...parts.slice(0, i))); } catch {}
      if (lst?.isSymbolicLink()) refuse(1, `${parts.slice(0, i).join("/")} is a symlink — refusing to write through it.`);
    }
  };
  const willWrite = (f, content) => {
    const fp = path.join(dir, f);
    refuseLinks(f);
    const present = fs.existsSync(fp);
    const keep = present && !o.forceDocs && f !== ".nojekyll";
    plan.push(keep ? `keep existing ${f}` : `${present ? "overwrite" : "write"} ${f}`);
    if (!keep) generated.push(path.normalize(f).split(path.sep).join("/"));
    if (!keep && !o.dryRun) { fs.mkdirSync(path.dirname(fp), { recursive: true }); fs.writeFileSync(fp, content); }
  };
  // .gitignore is never clobbered: an existing one is preserved and only the
  // missing safety entries (node_modules, secrets, cruft) are appended. A
  // template such as .env.example stays publishable unless it was already ignored.
  const mergeGitignore = () => {
    const fp = path.join(dir, ".gitignore");
    refuseLinks(".gitignore");
    const templates = [...new Set(listed.files.filter(isEnvTemplate).map((f) => `!${path.posix.basename(f)}`))];
    const existing = fs.existsSync(fp) ? fs.readFileSync(fp, "utf8") : null;
    const have = new Set((existing ?? "").split(/\r?\n/).map((l) => l.trim()));
    const add = gitignore.split("\n").map((l) => l.trim()).filter((l) => l && !have.has(l));
    if (add.includes(".env.*")) add.push(...templates);
    if (add.length) generated.push(".gitignore");
    if (existing === null) { plan.push("write .gitignore"); if (!o.dryRun) fs.writeFileSync(fp, add.join("\n") + "\n"); return; }
    if (!add.length) { plan.push("keep existing .gitignore (already covers safety entries)"); return; }
    plan.push(`append ${add.length} safety entr${add.length === 1 ? "y" : "ies"} to existing .gitignore`);
    if (!o.dryRun) fs.writeFileSync(fp, existing.replace(/\s*$/, "") + "\n\n# added by myrepo\n" + add.join("\n") + "\n");
  };
  willWrite("README.md", readme);
  // Never license someone's work twice: a licence under another name, or one
  // declared in package.json, is the owner's choice and stands.
  const otherLicence = fs.readdirSync(dir, { withFileTypes: true }).find((f) => !f.isDirectory() && /^(?:licen[sc]e|copying|unlicense)(?:[.-].*)?$/i.test(f.name) && f.name !== "LICENSE")?.name;
  let declared = null; try { declared = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).license; } catch {}
  if (otherLicence) plan.push(`keep existing ${otherLicence} (no MIT LICENSE added)`);
  else if (declared && declared !== "MIT" && !fs.existsSync(path.join(dir, "LICENSE"))) plan.push("no LICENSE added: package.json declares a different licence");
  else willWrite("LICENSE", license);
  mergeGitignore();
  if (o.pages) willWrite(path.join(pagesRoot, ".nojekyll"), "");
  if (!hasPageIndex && o.pages) willWrite(path.join(pagesRoot, "index.html"), landing);
  for (const p of plan) log("·", p);

  if (o.dryRun) {
    const files = [...new Set([...listed.files, ...generated])].sort();
    process.stdout.write(`${JSON.stringify({ dry_run: true, repo: `${login}/${o.name}`, exists, visibility: o.private ? "private" : "public", pages_url: o.pages ? `https://${login}.github.io/${o.name}/` : null, planned: plan, files_scanned: listed.files.length, files_to_publish: files.length, files: files.slice(0, 200), files_truncated: files.length > 200, local_paths_waived: found.paths.size }, null, 2)}\n`);
    log("◆", "dry run — nothing was created or pushed");
    return;
  }

  if (!hasGit) {
    const init = git(["init", "-q", "-b", "main"]);
    if (init.code !== 0) { process.stderr.write(`git init failed: ${init.err}\n`); process.exit(1); }
    if (!git(["config", "user.name"]).out) git(["config", "user.name", login]);
    if (!git(["config", "user.email"]).out) git(["config", "user.email", `${login}@users.noreply.github.com`]);
  }
  const staged = git(["add", "-A"]);
  if (staged.code !== 0) refuse(1, `git could not stage every file, so nothing was committed or pushed: ${staged.err.split("\n")[0]}`);
  // Second pass: the exact content about to be committed. It can differ from the
  // files on disk (forced or skipped index entries, filters, a late change).
  const index = newFindings();
  scanIndex(dir, index, machine, cleared);
  enforce(index, o.allowPaths, "staged content; nothing was committed or pushed");
  // Locale-independent "is there anything staged?" — avoids parsing git's
  // localized "nothing to commit" text.
  const hasStaged = git(["diff", "--cached", "--quiet"]).code !== 0;
  if (hasStaged) {
    const commit = git(["commit", "-q", "-m", `Publish ${o.title || humanTitle(o.name)} via myrepo${o.coAuthor ? `\n\nCo-authored-by: ${o.coAuthor}` : ""}`]);
    if (commit.code !== 0) { process.stderr.write(`commit failed: ${commit.err || commit.out}\n`); process.exit(1); }
    log("✓", "committed");
  } else {
    log("·", "nothing new to commit — publishing current HEAD");
  }
  // Last pass: every commit about to leave, including the one just made, in case
  // a commit hook changed it. Content already cleared is not read again.
  const outgoing = newFindings();
  scanHistory(dir, revisions, outgoing, machine, cleared);
  enforce(outgoing, o.allowPaths, "outgoing commits; nothing was pushed");
  log("✓", "outgoing commits scan clean");

  let pushedBranch = defaultBranch;
  if (exists) {
    const remoteUrl = `https://github.com/${login}/${o.name}.git`;
    if (git(["remote", "get-url", "origin"]).code === 0) git(["remote", "set-url", "origin", remoteUrl]);
    else git(["remote", "add", "origin", remoteUrl]);
    // Confirm origin resolves to exactly the intended repo before pushing —
    // never push to a stale/wrong origin if the rewrite silently failed.
    const actual = git(["remote", "get-url", "origin"]).out;
    if (actual.replace(/\.git$/, "") !== remoteUrl.replace(/\.git$/, "")) {
      process.stderr.write(`\n  ✗ origin is "${actual}", expected "${remoteUrl}" — refusing to push to the wrong repository.\n`);
      process.exit(1);
    }
    const push = git(["push", "-u", "origin", `HEAD:${defaultBranch}`]);
    if (push.code !== 0) { process.stderr.write(`push failed: ${push.err}\n`); process.exit(1); }
  } else {
    pushedBranch = git(["symbolic-ref", "--short", "HEAD"]).out || "main";
    const create = run("gh", ["repo", "create", `${login}/${o.name}`, o.private ? "--private" : "--public", "--source", dir, "--push", ...(o.desc ? ["--description", o.desc] : [])]);
    if (create.code !== 0) { process.stderr.write(`repo create failed: ${create.err}\n`); process.exit(1); }
  }
  log("✓", `pushed to ${login}/${o.name}`);

  let pagesUrl = null, pagesLive = false;
  if (o.pages) {
    // Preserve an existing Pages source (notably this repository's main:/docs)
    // instead of silently moving the live site to root:/. Configure only when
    // the destination has no Pages source yet.
    if (!pagesConfiguration) {
      const body = JSON.stringify({ source: { branch: pushedBranch, path: configuredPagesPath } });
      const enable = run("gh", ["api", "-X", "POST", `repos/${login}/${o.name}/pages`, "--input", "-"], { input: body });
      if (enable.code !== 0 && !/already exists|409/i.test(enable.err)) log("⚠", `Pages enable returned: ${enable.err.slice(0, 120)}`);
    } else log("·", `Pages already configured at ${defaultBranch}:${configuredPagesPath}; preserving it`);
    pagesUrl = `https://${login}.github.io/${o.name}/`;
    log("·", `Pages enabled — verifying ${pagesUrl} serves…`);
    for (let i = 0; i < 15; i++) {
      try {
        const res = await fetch(`${pagesUrl}?v=${i}`, { redirect: "follow", signal: AbortSignal.timeout(15000) });
        if (res.status === 200) { pagesLive = true; break; }
      } catch {}
      if (i < 14) await sleep(20000);
    }
    log(pagesLive ? "✓" : "⚠", pagesLive ? `live and serving: ${pagesUrl}` : `Pages enabled but not yet 200 (build can lag a few minutes): ${pagesUrl}`);
  }

  const repoUrl = `https://github.com/${login}/${o.name}`;
  const manifestPath = recordPublish({ repo: repoUrl, visibility: o.private ? "private" : "public", pages_url: pagesUrl, pages_live: pagesLive, has_app: hasIndex, allow_paths: o.allowPaths, local_paths_waived: found.paths.size });
  process.stdout.write(`${JSON.stringify({ repo: repoUrl, visibility: o.private ? "private" : "public", pages_url: pagesUrl, pages_live: pagesLive, has_app: hasIndex, myrepo_version: MYREPO_VERSION, publish_log: manifestPath }, null, 2)}\n`);
  process.stderr.write(`\n  ◆ Published: ${repoUrl}${pagesUrl ? `\n  ▶ Live in browser: ${pagesUrl}${pagesLive ? "" : " (building…)"}` : ""}\n`);
  // Version confession + update awareness.
  const newer = await checkForUpdate(MYREPO_VERSION);
  process.stderr.write(`  myrepo ${MYREPO_VERSION}${newer ? `  ↑ update available: ${newer} — git pull in the skills repo` : ""}${manifestPath ? `  ·  logged to ${manifestPath.replaceAll("\\", "/")}` : ""}\n\n`);
}

main().catch((e) => { process.stderr.write(`myrepo failed: ${e.message}\n`); process.exit(1); });
