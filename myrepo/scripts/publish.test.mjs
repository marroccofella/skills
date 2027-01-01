// Runs the real publisher against throwaway projects. git is real; every gh command, every git push and
// every network request is stubbed, so nothing can be published and no account is needed.
//   node myrepo/scripts/publish.test.mjs [--publisher <another publish.mjs>] [--only <part of a case name>]
// Credentials below are made up and assembled at run time, so this file never looks like a leak itself.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
delete process.env.MOMM_EVIDENCE_HOME; // repository-wide test isolation rule

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, "..", "..");
const option = (name) => { const at = process.argv.indexOf(name); return at < 0 ? null : process.argv[at + 1]; };
const other = option("--publisher"), only = option("--only");
const publisher = other ? path.resolve(other) : path.join(here, "publish.mjs");
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "myrepo-test-")));
const home = path.join(root, "home"), temp = path.join(root, "temp"), stub = path.join(root, "stub.cjs");
fs.mkdirSync(home); fs.mkdirSync(temp);
fs.writeFileSync(path.join(home, ".gitconfig"), "[user]\n\tname = Fixture\n\temail = fixture@users.noreply.github.com\n[core]\n\tautocrlf = false\n");
fs.writeFileSync(stub, `
const cp = require("node:child_process"), fs = require("node:fs"), real = cp.spawnSync;
const note = (o) => fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(o) + "\\n");
const reply = (status, stdout = "", stderr = "") => ({ status, stdout, stderr });
cp.spawnSync = (cmd, args, opts) => {
  const line = args.join(" ");
  if (cmd === "git" && args.includes("push")) { note({ push: args }); return reply(0); }
  if (cmd === "git") return real(cmd, args, opts);
  if (cmd !== "gh") throw new Error("blocked: " + cmd);
  note({ gh: args, input: opts && opts.input });
  if (line.startsWith("api user")) return reply(0, "tester\\n");
  if (line.startsWith("repo view")) return process.env.STUB_VIEW ? reply(0, process.env.STUB_VIEW) : reply(1, "", process.env.STUB_VIEW_ERROR || "GraphQL: Could not resolve to a Repository with the name 'tester/app'. (repository)");
  if (line.includes("/commits/")) return reply(0, process.env.STUB_SHA);
  if (line.startsWith("repo create") || line.includes("-X POST")) return reply(0, "{}");
  return reply(1, "", "HTTP 404: Not Found");
};
require("node:module").syncBuiltinESMExports();
globalThis.fetch = async () => ({ status: 200, ok: true });
`);
const env = { ...process.env, HOME: home, USERPROFILE: home, TEMP: temp, TMP: temp, TMPDIR: temp, NO_UPDATE_CHECK: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(home, ".gitconfig") };
const git = (dir, ...args) => { const r = spawnSync("git", args, { cwd: dir, env, encoding: "utf8" }); assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
const put = (dir, files) => { for (const [file, contents] of Object.entries(files)) { const full = path.join(dir, file); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, contents); } };

const VALUE = "v7Zq4mN8rT2x" + "K6pLw3Yb", label = "SERVICE_TOK" + "EN", login = "pass" + "word";
const KEY = "-----BEGIN PRIVATE " + "KEY-----\nZmFrZQ==\n-----END PRIVATE " + "KEY-----\n";
const assign = `const ${label} = "${VALUE}";\n`;
const sep = String.fromCharCode(92), profile = (name) => ["C:", "Users", name, "work"].join(sep);
const leak = `see ${profile("marcus99")}\n`, page = { "index.html": "<title>x</title>" };
const tree = (files) => (dir) => put(dir, { ...page, ...files });
const start = (dir, files = {}) => { put(dir, { ...page, ...files }); git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A", "-f"); git(dir, "commit", "-qm", "one"); };
// Commits `files`, then deletes them: they survive only in history.
const deleted = (files) => (dir) => { start(dir, files); for (const file of Object.keys(files)) fs.rmSync(path.join(dir, file)); git(dir, "add", "-A"); git(dir, "commit", "-qm", "two"); };
const PUBLIC = JSON.stringify({ visibility: "PUBLIC", defaultBranchRef: { name: "main" } });
const linked = (make) => (dir) => { try { make(dir); } catch (e) { if (e.code === "EPERM") return "skip"; throw e; } }; // Windows without the symlink privilege

const SECRET = /secrets? found|secret-bearing|inline credential/, PATHS = /local paths found|contains a leak/;
// name, project, { args, env, stops: expected message (absent = must publish), then: extra assertions }
const cases = [
  ["a clean project is published", tree({}), { then: (r) => { assert(fs.existsSync(path.join(r.dir, "LICENSE"))); assert(r.calls.some((c) => c.gh?.includes("--public"))); assert(!/Co-authored-by/i.test(git(r.dir, "log", "-1", "--format=%B")), "no model is credited unasked"); } }],
  ["a repository with no commits yet is published", (dir) => { tree({})(dir); git(dir, "init", "-q", "-b", "main"); }, {}],
  ["--co-author is added when given", tree({}), { args: ["--co-author", "A B <a@users.noreply.github.com>"], then: (r) => assert.match(git(r.dir, "log", "-1", "--format=%B"), /Co-authored-by: A B/) }],

  // History
  ["history: --allow-paths never hides a credential in a later file", deleted({ "a.md": leak, "b.js": assign }), { args: ["--allow-paths"], stops: SECRET }],
  ["history: --allow-paths never hides a credential in the same file", deleted({ "a.js": `// ${leak}${assign}` }), { args: ["--allow-paths"], stops: SECRET }],
  ["history: --allow-paths still waives a path on its own", deleted({ "a.md": leak }), { args: ["--allow-paths"] }],
  ["history: a deleted .pem key", deleted({ "server.pem": KEY }), { stops: SECRET }],
  ["history: a deleted binary key store", deleted({ "release.p12": Buffer.from([0, 1, 2, 0, 3]) }), { stops: SECRET }],
  ["history: a deleted .env", deleted({ ".env": "MODE=dev\n" }), { stops: SECRET }],
  ["history: a key stored under two names", deleted({ "a.bin": Buffer.from([0, 9]), "b.key": Buffer.from([0, 9]) }), { stops: SECRET }],
  ["history: a non-ASCII file name", deleted({ "caf\u00e9.js": assign }), { stops: SECRET }],
  ["history: a harmless non-ASCII extensionless file is no obstacle", deleted({ "caf\u00e9": "hello" }), {}],
  ["history: a credential on another branch", (dir) => { start(dir); git(dir, "switch", "-qc", "side"); put(dir, { "a.js": assign }); git(dir, "add", "-A"); git(dir, "commit", "-qm", "side"); git(dir, "switch", "-q", "main"); }, { stops: SECRET }],
  ["history: a credential brought in by a merge commit", (dir) => { start(dir); git(dir, "switch", "-qc", "side"); put(dir, { "s.txt": "s" }); git(dir, "add", "-A"); git(dir, "commit", "-qm", "s"); git(dir, "switch", "-q", "main"); put(dir, { "m.txt": "m" }); git(dir, "add", "-A"); git(dir, "commit", "-qm", "m"); git(dir, "merge", "-q", "--no-commit", "side"); put(dir, { "evil.js": assign }); git(dir, "add", "-A"); git(dir, "commit", "-qm", "merge"); git(dir, "rm", "-q", "evil.js"); git(dir, "commit", "-qm", "rm"); }, { stops: SECRET }],
  ["history: a credential in a commit message", (dir) => { start(dir); git(dir, "commit", "-q", "--allow-empty", "-m", `rotate ${label}="${VALUE}"`); }, { stops: SECRET }],
  ["history: a broken ref is refused with a reason", (dir) => { start(dir); fs.writeFileSync(path.join(dir, ".git", "refs", "heads", "bad"), "1".repeat(40) + "\n"); }, { stops: /could not be checked/ }],
  ["history: only commits being added are judged for an existing repository", deleted({ "a.js": assign }), { existing: true }],
  ["history: a new commit to an existing repository is judged", (dir) => { start(dir); const base = git(dir, "rev-parse", "HEAD"); put(dir, { "server.key": KEY }); git(dir, "add", "-A"); git(dir, "commit", "-qm", "key"); git(dir, "rm", "-q", "server.key"); git(dir, "commit", "-qm", "gone"); return { STUB_VIEW: PUBLIC, STUB_SHA: base }; }, { stops: SECRET }],

  // Files
  ...Object.entries({
    "unquoted YAML": { "config.yml": `${login}: ${VALUE}\n` }, "unquoted KEY=value": { "app.conf": `API_${label}=${VALUE}\n` }, "a shell export": { "run.sh": `export ${label}=${VALUE}\n` },
    "an extensionless file": { Dockerfile: `ENV ${label}=${VALUE}\n` }, "a provider token under a neutral name": { "a.js": `const gh = "${"gh" + "p_"}${VALUE}${VALUE}";\n` },
    "a database URL": { "a.js": `connect("postgres://app:${VALUE}@db.internal/app");\n` }, "a database URL on this machine": { "a.js": `connect("postgres://app:${VALUE}@localhost/app");\n` },
    "a credential after binary data": { "a.js": Buffer.concat([Buffer.alloc(9000), Buffer.from(assign)]) }, "a backtick string": { "a.js": `const ${label} = \`${VALUE}\`;\n` },
    "a typed declaration": { "a.ts": `const ${label}: string = "${VALUE}";\n` }, "a value containing $ and (": { "a.js": `const db_${login} = "v7Zq$4mN(8rT2x";\n` },
    "PowerShell": { "deploy.ps1": `$${label} = "${VALUE}"\n` }, "a notebook": { "n.ipynb": JSON.stringify({ source: [`${label} = "${VALUE}"\n`] }) }, "PHP": { "a.php": `<?php return ['${label}' => '${VALUE}'];` },
    "Terraform": { "main.tf": `service_${label} = "${VALUE}"\n` }, "XML": { "web.xml": `<${login}>${VALUE}</${login}>` }, "UTF-16 with a mark": { "c.json": Buffer.from(`\ufeff{"${label}": "${VALUE}"}`, "utf16le") },
    "UTF-16 without a mark": { "c.json": Buffer.from(`{"${label}": "${VALUE}"}`, "utf16le") }, "a random value that starts like a placeholder": { "a.js": `const ${label} = "test${VALUE}";\n` },
    "a provider token that happens to contain 123456": { "a.js": `const x = "${"gh" + "p_"}AbKdQ7w9123456XyZ9x8V7u6T5s4R3q2P1o0";\n` },
    "UTF-32": { "c.json": Buffer.concat([Buffer.from([0xff, 0xfe, 0, 0]), ...[...assign].map((c) => Buffer.from([c.charCodeAt(0), 0, 0, 0]))]) },
    "text holding a stray NUL byte": { "a.js": `\0// note\n${assign}` },
    "an encrypted private key": { "notes.txt": KEY.replace("PRIVATE", "ENCRYPTED PRIVATE") },
  }).map(([what, files]) => [`files: ${what}`, tree(files), { stops: SECRET }]),
  ["files: a tracked node_modules folder", (dir) => start(dir, { "node_modules/x/a.js": assign }), { stops: SECRET }],
  ["files: an untracked node_modules folder is not published", tree({ "node_modules/x/a.js": assign }), { then: (r) => assert(!git(r.dir, "ls-files").includes("node_modules")) }],
  ["files: node_modules that .gitignore lets back in is listed in the preview", tree({ ".gitignore": "node_modules/\n!node_modules/\n", "node_modules/x.txt": "x" }), { args: ["--dry-run"], dry: true, then: (r) => assert(JSON.parse(r.out).files.includes("node_modules/x.txt")) }],
  ["files: an ordinary local development URL is fine", tree({ "a.js": `connect("postgres://postgres:postgres@localhost/app"); connect("redis://app:devpassword@localhost");\n` }), {}],
  ["files: staged content that differs from the disk", (dir) => { start(dir, { "a.js": assign }); git(dir, "commit", "-q", "--amend", "-m", "x"); git(dir, "rm", "-q", "--cached", "a.js"); git(dir, "commit", "-q", "--amend", "-m", "x"); git(dir, "reflog", "expire", "--expire=now", "--all"); git(dir, "add", "a.js"); git(dir, "update-index", "--skip-worktree", "a.js"); put(dir, { "a.js": "clean\n" }); }, { stops: SECRET, then: (r) => assert.equal(git(r.dir, "log", "--format=%s"), "x", "nothing may be committed") }],
  ["files: a commit hook cannot add a credential", (dir) => { start(dir); const hook = path.join(dir, ".git", "hooks", "pre-commit"); fs.mkdirSync(path.dirname(hook), { recursive: true }); fs.writeFileSync(hook, `#!/bin/sh\necho '${assign.trim()}' > hooked.js\ngit add hooked.js\n`, { mode: 0o755 }); }, { stops: SECRET }],
  ["files: a credential in --desc", tree({}), { args: ["--desc", `${label}="${VALUE}"`], stops: SECRET }],
  ["files: .env.example is published, .env is not", tree({ ".env.example": `API_${label}=your-value-here\n`, ".env": `API_${label}=${VALUE}\n`, ".gitignore": ".env\n" }), { then: (r) => assert.deepEqual(git(r.dir, "ls-files").split("\n").filter((f) => f.startsWith(".env")), [".env.example"]) }],
  ["files: a real value in .env.example", tree({ ".env.example": `API_${label}=${VALUE}\n` }), { stops: SECRET }],
  ["files: an .env that is not ignored", tree({ ".env": "MODE=dev\n" }), { stops: SECRET }],

  // Local paths
  ["paths: a name that merely starts like a placeholder", tree({ "a.md": `see ${profile("yousef")}\n` }), { stops: PATHS }],
  ["paths: /home with such a name", tree({ "a.md": "see /home/" + "username2/work\n" }), { stops: PATHS }],
  ["paths: documented placeholders are fine", tree({ "a.md": `see ${profile("<you>")}, ${profile("...")} and /home/user/work\n` }), {}],
  ["paths: this project's own folder, in any spelling", (dir) => tree({ "a.json": JSON.stringify({ at: path.dirname(dir) }) })(dir), { stops: PATHS }],
  ["paths: a symlink's target", linked((dir) => { tree({})(dir); fs.symlinkSync("/home/" + "marcus99/notes", path.join(dir, "link")); }), { stops: PATHS }],
  ["paths: --allow-paths waives them", tree({ "a.md": leak }), { args: ["--allow-paths"] }],

  // Options and destination
  ["options: --desc never swallows --dry-run", tree({}), { args: ["--desc", "--dry-run"], stops: /Missing value for --desc/, untouched: true }],
  ["options: '..' is not a repository name", tree({}), { args: ["--name", ".."], stops: /valid repo name/, untouched: true }],
  ["options: a name GitHub would reject is refused", tree({}), { args: ["--name", "app.git"], stops: /valid repo name/, untouched: true }],
  ["a dry run changes nothing and lists the files", tree({ "b.txt": "b" }), { args: ["--dry-run"], dry: true, untouched: true, then: (r) => assert.deepEqual(JSON.parse(r.out).files.sort(), [".gitignore", ".nojekyll", "LICENSE", "README.md", "b.txt", "index.html"]) }],
  ["a project inside another repository is refused before anything is written", (dir) => { git(path.dirname(dir), "init", "-q"); tree({})(dir); }, { stops: /inside an existing git repository/, untouched: true }],
  ["unknown visibility is refused", tree({}), { env: { STUB_VIEW: "not json" }, stops: /unknown visibility/, untouched: true }],
  ["a failed lookup is not taken for a missing repository", tree({}), { env: { STUB_VIEW_ERROR: "connection reset" }, stops: /Could not tell whether/, untouched: true }],
  ["an existing remote is refused before a repository is created", (dir) => { start(dir); git(dir, "remote", "add", "origin", "https://example.invalid/x.git"); }, { stops: /already has a remote named/, untouched: true }],
  ["Pages uses the branch that was pushed", (dir) => { start(dir); git(dir, "branch", "-m", "master"); }, { then: (r) => assert.equal(JSON.parse(r.calls.find((c) => c.gh?.includes("POST")).input).source.branch, "master") }],
  ["another licence is not overridden with MIT", tree({ "LICENSE.md": "Apache License 2.0\n" }), { then: (r) => assert(!fs.existsSync(path.join(r.dir, "LICENSE"))) }],
  ["a folder is not a licence", tree({ "license-data/notes.txt": "n" }), { then: (r) => assert(fs.existsSync(path.join(r.dir, "LICENSE"))) }],
  ["a dry run says when its file list is cut short", tree(Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`f${i}.txt`, "x"]))), { args: ["--dry-run"], dry: true, then: (r) => { const plan = JSON.parse(r.out); assert.equal(plan.files_truncated, true); assert.equal(plan.files_scanned, 202); assert.equal(plan.files.length, 200); } }],
  ["documentation examples of provider tokens are fine", tree({ "a.md": `${"gh" + "p_"}abcdefghijklmnopqrstuvwxyz0123456789 ${"AK" + "IA"}IOSFODNN7EXAMPLE ${"gh" + "p_"}${"x".repeat(36)}\n` }), {}],
  ["a licence declared in package.json is not contradicted", tree({ "package.json": '{"license":"Apache-2.0"}' }), { then: (r) => assert(!fs.existsSync(path.join(r.dir, "LICENSE"))) }],
  ["a symlinked .gitignore is not written through", linked((dir) => { tree({})(dir); put(path.dirname(dir), { outside: "keep\n" }); fs.symlinkSync(path.join(path.dirname(dir), "outside"), path.join(dir, ".gitignore")); }), { args: ["--allow-paths"], stops: /is a symlink/, then: (r) => assert.equal(fs.readFileSync(path.join(path.dirname(r.dir), "outside"), "utf8"), "keep\n") }],
].filter(([name]) => !only || name.includes(only));
assert(cases.length, "no case matches --only");

const files = (dir) => { const out = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === ".git") continue; const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out.push(path.relative(dir, f)); } }; walk(dir); return out.sort(); };
async function run([, setup, want], i) {
  const dir = path.join(root, `case${i}`, "app"), log = path.join(root, `log${i}`);
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(log, "");
  const prepared = setup(dir);
  if (prepared === "skip") return "skipped: this account may not create symlinks";
  const extra = { ...want.env, ...(typeof prepared === "object" ? prepared : {}), ...(want.existing ? { STUB_VIEW: PUBLIC, STUB_SHA: git(dir, "rev-parse", "HEAD") } : {}) };
  const before = files(dir);
  const r = await new Promise((resolve) => {
    const child = spawn(process.execPath, ["-r", stub, publisher, "--name", "app", "--dir", dir, ...(want.args ?? [])], { cwd: root, env: { ...env, ...extra, STUB_LOG: log } });
    let out = "", err = "";
    child.stdout.on("data", (d) => { out += d; }); child.stderr.on("data", (d) => { err += d; });
    child.on("close", (code) => resolve({ code, out, err, dir }));
  });
  r.calls = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const published = r.calls.some((c) => c.push || (c.gh?.[0] === "repo" && c.gh[1] === "create"));
  assert(!(r.out + r.err).includes(VALUE), "output must never repeat a credential");
  if (want.stops) { assert(!published, "PUBLISHED, but must be refused"); assert.notEqual(r.code, 0); assert.match(r.err, want.stops); }
  else { assert.equal(r.code, 0, r.err); assert.equal(published, !want.dry, r.err); }
  if (want.untouched) assert.deepEqual(files(dir), before, "project files must be untouched");
  want.then?.(r);
  return null;
}

const results = new Array(cases.length);
let next = 0, failed = 0;
await Promise.all(Array.from({ length: Math.min(6, Math.max(2, os.cpus().length)) }, async () => {
  while (next < cases.length) { const i = next++; try { results[i] = { note: await run(cases[i], i) }; } catch (e) { results[i] = { error: String(e.message).split("\n").slice(0, 6).join("\n       ") }; } }
}));
results.forEach((r, i) => { if (r.error) failed += 1; console.log(`${r.error ? "FAIL" : "ok  "} ${cases[i][0]}${r.note ? ` (${r.note})` : ""}${r.error ? `\n       ${r.error}` : ""}`); });

// The version is stated in several places; they must agree.
if (!other && !only) {
  const read = (...parts) => fs.readFileSync(path.join(repo, ...parts), "utf8");
  const version = /MYREPO_VERSION = "([\d.]+)"/.exec(read("myrepo", "scripts", "publish.mjs"))[1];
  const agree = { "versions.json": JSON.parse(read("versions.json")).myrepo === version, "CHANGELOG.md": new RegExp(`^# ${version.replaceAll(".", "\\.")}\\b`).test(read("myrepo", "CHANGELOG.md")), "docs/myrepo/index.html": read("docs", "myrepo", "index.html").includes(`myrepo ${version}`), "SKILL.md names no version of its own": !/myrepo \d+\.\d+/.test(read("myrepo", "SKILL.md")) };
  for (const [where, ok] of Object.entries(agree)) { if (!ok) failed += 1; console.log(`${ok ? "ok  " : "FAIL"} version ${version}: ${where}`); }
}
fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exitCode = failed ? 1 : 0;
