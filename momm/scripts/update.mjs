#!/usr/bin/env node
// The recovery copy is deliberately self-contained: builtins only, never imports
// from the checkout it replaces. Keep the receipt outside versioned files.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
// Windows launch guard (see launch-guard.mjs): a bare command launched without a shell is looked up in
// THIS process's current directory before PATH unless this process carries the variable. Kept inline so
// a script copied on its own still runs.
if (process.platform === "win32" && !process.env.NoDefaultCurrentDirectoryInExePath) process.env.NoDefaultCurrentDirectoryInExePath = "1";

export const REMOTE = "https://github.com/marroccofella/skills.git";
export const MANIFEST_URL = "https://raw.githubusercontent.com/marroccofella/skills/main/versions.json";
export const SIGNER = "https://github.com/marroccofella/skills/.github/workflows/momm-release.yml@refs/heads/main";
export const ISSUER = "https://token.actions.githubusercontent.com";
const ENTRY = fileURLToPath(import.meta.url);
const VERSION = /^\d+\.\d+\.\d+$/;
const SHA = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40,64}$/;
const TARGETS = new Set(["codex", "claude", "gemini", "antigravity"]);
const okLink = r => ["linked", "already_linked", "canonical"].includes(r.status);
export const hash = bytes => createHash("sha256").update(bytes).digest("hex");
export const safeText = value => String(value).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
// Windows launch discipline (gate rev_20260919023950_h6hn). A direct spawn of a bare name
// tries the working directory BEFORE PATH unless the CALLING process already carries
// NoDefaultCurrentDirectoryInExePath, which cannot be assumed; MOMM runs inside clones and
// reviewed projects, so a git.exe, taskkill.exe or cmd.exe planted there must never be
// chosen. System tools are named by their absolute System32 path, and any other bare
// name is resolved here to an absolute PATH entry that lies outside the working directory.
export const systemTool = (name, env = process.env) => [env.SystemRoot || env.windir || "C:\\Windows", "System32", name].join("\\");
// The updater imports nothing from MOMM on purpose: it is the component that has to keep working in
// a partly broken installation, since it is how a user gets out of one. So it carries its own copy of
// the executable rule in process-scope.mjs (pathEntryOutside / executableOutside) rather than importing
// it. executable-resolution.test.mjs runs the same attack matrix against both, so the copies cannot
// drift apart unnoticed; drift between resolvers is exactly how this hole survived a previous fix.
function updaterEntryOutside(entry, root) {
  const win = path.win32, bare = String(entry ?? "").replace(/^"|"$/g, "");
  if (!bare || !win.isAbsolute(bare)) return false;
  const real = q => { try { return String(fs.realpathSync.native(q)); } catch { return null; } };
  const rootLiteral = win.resolve(String(root || ".")), rootReal = real(rootLiteral), resolved = real(bare);
  if (!rootReal || !resolved) return false;
  const within = (base, q) => { const rel = win.relative(base.toLowerCase(), q.toLowerCase()); return rel === "" || (rel !== ".." && !rel.startsWith("..\\") && !win.isAbsolute(rel)); };
  return ![rootLiteral, rootReal].some(base => within(base, win.resolve(bare)) || within(base, resolved));
}
function updaterExecutableOutside(resolved, root) {
  const win = path.win32;
  const real = q => { try { return String(fs.realpathSync.native(q)); } catch { return null; } };
  const rootLiteral = win.resolve(String(root || ".")), rootReal = real(rootLiteral);
  if (!rootReal || !resolved) return false;
  const within = (base, q) => { const rel = win.relative(base.toLowerCase(), q.toLowerCase()); return rel === "" || (rel !== ".." && !rel.startsWith("..\\") && !win.isAbsolute(rel)); };
  return !within(rootLiteral, resolved) && !within(rootReal, resolved);
}
// POSIX (1.17 A1 follow-up, 29 September 2026): off Windows the name used to come back unchanged, so
// spawnSync searched the child's PATH and an entry inside the skills clone, or inside the working
// directory (--check-all runs from a reviewed project), could supply git, gitsign or a CLI. Same rule as
// process-scope.mjs posixTool, copied because this file imports nothing from MOMM: an absolute PATH
// entry outside the working directory AND the clone (literal and real path), a regular file with an
// execute bit, whose real path is outside both too. executable-resolution.test.mjs holds both copies
// to one attack matrix. The clone is the one this updater belongs to (a retained recovery copy lives
// in <clone>/.git/momm, two levels down as well).
const CLONE_ROOT = path.resolve(path.dirname(ENTRY), "../..");
// An absolute command (gate-3 review of 1.17.0): its real path, and only when both it and the path as
// named lie outside the working directory and the clone by both of their spellings; otherwise null. The same rule as
// process-scope.mjs posixTool and windowsTool apply to an absolute path.
function updaterAbsolute(command, cwd, { platform = process.platform, files = fs, project = CLONE_ROOT } = {}) {
  const win = platform === "win32", P = win ? path.win32 : path.posix;
  const real = q => { try { return String(win ? files.realpathSync.native(q) : files.realpathSync(q)); } catch { return null; } };
  // Case is folded on every platform (final review of 1.17.0): on a case-insensitive volume (Windows, and
  // macOS by default) a path that differs only in case is the same folder, so it counts as inside. On a
  // case-sensitive volume folding can only refuse more, never launch more.
  const key = q => q.toLowerCase();
  const within = (base, q) => { const rel = P.relative(key(base), key(q)); return rel === "" || (rel !== ".." && !rel.startsWith(".." + P.sep) && !P.isAbsolute(rel)); };
  const resolved = P.isAbsolute(String(command)) ? real(String(command)) : null;
  if (!resolved) return null;
  for (const root of new Set([P.resolve(String(cwd || process.cwd())), project].filter(Boolean).map(String))) {
    const rootReal = real(root);
    if (!rootReal || [resolved, P.resolve(String(command))].some(q => within(root, q) || within(rootReal, q))) return null;
  }
  return resolved;
}
function updaterPosixTool(command, cwd, { env, files, project }) {
  const P = path.posix, name = String(command);
  if (name.includes("/")) {
    if (P.isAbsolute(name)) {
      const resolved = updaterAbsolute(name, cwd, { platform: "linux", files, project });
      if (resolved) return resolved;
      throw Object.assign(new Error(`${name}: refused: not found, or its real path lies inside the working directory or the skills clone`), { code: "ENOENT" });
    }
    throw Object.assign(new Error(`${name}: refused: a relative path containing a separator would be looked up from the working directory`), { code: "ENOENT" });
  }
  const real = q => { try { return String(files.realpathSync(q)); } catch { return null; } };
  const roots = [...new Set([P.resolve(String(cwd || process.cwd())), project].filter(Boolean).map(String))].map(r => [r, real(r)]);
  if (roots.some(([, r]) => !r)) throw Object.assign(new Error(`cannot resolve the working directory or the skills clone, so ${name} cannot be checked against them`), { code: "ENOENT" });
  // Case folded as in updaterAbsolute: a spelling that differs only in case counts as inside (fail closed).
  const within = (base, q) => { const rel = P.relative(base.toLowerCase(), q.toLowerCase()); return rel === "" || (rel !== ".." && !rel.startsWith("../") && !P.isAbsolute(rel)); };
  const outside = q => roots.every(([literal, resolved]) => !within(literal, q) && !within(resolved, q));
  for (const entry of String(env?.PATH ?? "").split(":")) {
    const dir = real(entry);
    if (!entry || !P.isAbsolute(entry) || !dir || !outside(P.resolve(entry)) || !outside(dir)) continue;
    const candidate = P.join(entry, name);
    try {
      const st = files.statSync(candidate);
      if (!st.isFile() || !(Number(st.mode) & 0o111)) continue;
      const resolved = real(candidate); // resolve ONCE and return what was checked
      if (resolved && outside(resolved)) return resolved;
    } catch {}
  }
  throw Object.assign(new Error(`${name} was not found on an absolute PATH entry outside the working directory and the skills clone`), { code: "ENOENT" });
}
export function resolveTool(command, cwd, { env = process.env, platform = process.platform, fs: files = fs, project = CLONE_ROOT, extensions = [".exe", ".com"] } = {}) {
  if (platform !== "win32") return updaterPosixTool(command, cwd, { env, files, project });
  if (/[\\/]/.test(command)) {
    // A relative path with a separator is looked up from the working directory: refused, as on POSIX.
    if (!path.win32.isAbsolute(command)) throw Object.assign(new Error(`${command}: refused: a relative path containing a separator would be looked up from the working directory`), { code: "ENOENT" });
    const resolved = updaterAbsolute(command, cwd, { platform, files, project });
    if (resolved) return resolved;
    throw Object.assign(new Error(`${command}: refused: not found, or its real path lies inside the working directory or the skills clone`), { code: "ENOENT" });
  }
  const pathValue = Object.entries(env).find(([key]) => key.toLowerCase() === "path")?.[1] || "";
  const real = p => fs.realpathSync.native(p);
  // An unresolvable working directory is a failure to CHECK, not a tool that is missing: say so
  // rather than letting a raw ENOENT from realpath escape to the caller.
  const root = cwd || process.cwd();
  try { real(root); }
  catch (e) { throw Object.assign(new Error(`cannot resolve the working directory, so ${command} cannot be checked against it: ${e.message}`), { code: "ENOENT" }); }
  // The PATH directory as well as the executable must lie outside the working directory, by literal
  // and by real path. Checking only the executable let a link in a project directory on PATH pick
  // any executable outside the project (independent review of 3d7a8be).
  for (const directory of pathValue.split(";").map(d => d.replace(/^"|"$/g, "")).filter(d => updaterEntryOutside(d, root))) {
    for (const extension of path.extname(command) ? [""] : extensions) {
      const candidate = path.join(directory, command + extension);
      try {
        if (!fs.statSync(candidate).isFile()) continue;
        // Resolve ONCE and return what was checked.
        const resolved = real(candidate);
        if (!updaterExecutableOutside(resolved, root)) continue;
        return resolved;
      } catch {}
    }
  }
  throw Object.assign(new Error(`${command} was not found on an absolute PATH entry outside the working directory`), { code: "ENOENT" });
}
// 1.17.3 (field report, 6 October 2026): where a harness launcher (gemini, claude, agy) is, or null. The
// installers ask this instead of timing `<command> --version`: a Gemini CLI that took more than five seconds
// to print its version was reported as not installed, and the update that replayed its scope was refused.
// It is the rule above with the clone as the folder nothing may come from, wherever the installer was
// started (a home folder that holds the user's own PATH entries must not hide them). On Windows the npm
// shims count as well, because the installers start these launchers through cmd.exe.
export function harnessLauncher(command, { env = process.env, platform = process.platform, fs: files = fs, project = CLONE_ROOT } = {}) {
  try { return resolveTool(command, project, { env, platform, fs: files, project, extensions: [".exe", ".com", ".cmd", ".bat"] }); }
  catch { return null; }
}
export function run(command, args, cwd, options = {}) {
  // Resolved against the PATH the child is given (options.env), the one spawnSync itself would search.
  try { command = resolveTool(command, cwd, { env: options.env || process.env }); }
  catch (e) { throw Object.assign(new Error(`${command} failed: ${e.message}`), { code: e.code }); }
  const p = spawnSync(command, args, { cwd, encoding: "utf8", shell: false,
    windowsHide: true, timeout: 60_000, maxBuffer: 32 * 1024 * 1024, ...options });
  if (p.error || p.status !== 0) throw Object.assign(new Error(`${command} failed: ${safeText(p.error?.message || p.stderr || p.stdout).slice(0, 3000)}`), { code: p.error?.code || "command_failed" });
  return p.stdout;
}
export const git = (root, ...args) => run("git", args, root).trim();
export function repoRoot(start) { return git(start, "rev-parse", "--show-toplevel"); }
export function stateDir(root) {
  return path.resolve(root, git(root, "rev-parse", "--git-path", "momm"));
}
function regular(file, optional = false) {
  try {
    const s = fs.lstatSync(file);
    if (!s.isFile() || s.isSymbolicLink() || s.nlink > 1) throw new Error(`Unsafe local state file: ${file}`);
    return true;
  } catch (e) { if (optional && e.code === "ENOENT") return false; throw e; }
}
function directory(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(dir).isDirectory() || fs.lstatSync(dir).isSymbolicLink()) throw new Error("Unsafe update state directory");
}
export function atomic(file, data) {
  regular(file, true);
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    const fd = fs.openSync(temp, "wx", 0o600);
    try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(temp, file);
  } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}
function readJSON(file) { regular(file); return JSON.parse(fs.readFileSync(file, "utf8")); }
function writeJSON(file, value) { atomic(file, `${JSON.stringify(value, null, 2)}\n`); }
export function readLock(root, required = true) {
  const file = path.join(stateDir(root), "momm.lock");
  if (!regular(file, true)) {
    if (!required) return null;
    throw Object.assign(new Error("installation_receipt_missing: this may be a new uninstalled clone or a legacy installation. Follow https://marroccofella.github.io/skills/momm/releases/bootstrap.html. Preserve any old clone and links; do not run an unverified installer or invent a receipt. A separately trusted bootstrap.mjs --check --existing <clone> identifies prerequisites without changing anything."), { code: "installation_receipt_missing" });
  }
  const lock = readJSON(file);
  if (lock.schema !== "momm-lock/1" || !["stable", "pinned", "main"].includes(lock.channel) ||
      !["install.mjs", "momm/scripts/install.mjs"].includes(lock.installer) ||
      !Array.isArray(lock.targets) || lock.targets.some(t => !TARGETS.has(t)) ||
      !Array.isArray(lock.custom_dirs) || lock.custom_dirs.some(d => typeof d !== "string" || !path.isAbsolute(d)) ||
      (!lock.targets.length && !lock.custom_dirs.length)) throw new Error("Invalid momm.lock; restore the receipt or repeat explicit installation.");
  return lock;
}
function current(root) {
  const version = JSON.parse(fs.readFileSync(path.join(root, "versions.json"), "utf8")).momm;
  return { version, commit: git(root, "rev-parse", "HEAD"), dispatcher_sha256: hash(fs.readFileSync(path.join(root, "momm/scripts/multi-review.mjs"))), updater_sha256: hash(fs.readFileSync(path.join(root, "momm/scripts/update.mjs"))), protocol_sha256: hash(fs.readFileSync(path.join(root, "momm/SKILL.md"))) };
}
export function recordInstall(root, installer, results, { dryRun = false, skills = ["momm"] } = {}) {
  if (dryRun) return null;
  try { root = repoRoot(root); }
  catch { return { updater_available: false, reason: "Installation linked successfully, but this is not an accessible Git clone. Explicit updates require a Git clone; no harness receipt was guessed." }; }
  const dir = stateDir(root);
  // During replay only the parent transaction is allowed to commit the receipt.
  if (fs.existsSync(path.join(dir, "transaction.json"))) return { updater_available:false, receipt_deferred:true, reason:"The active or interrupted update owns the receipt. Link results are separate; finish or recover that transaction before a new explicit installation can be recorded." };
  const targets = [], custom_dirs = [], installations = [];
  for (const row of results) {
    const links = row.links || [row];
    if (!links.some(r => (!r.skill || r.skill === "momm") && okLink(r))) continue;
    const rowSkills = [...new Set(links.filter(okLink).map(r => r.skill || "momm"))];
    if (TARGETS.has(row.target)) {
      targets.push(row.target);
      installations.push({ target: row.target, installer, skills: rowSkills });
    }
    if (row.target === "custom") {
      const dest = links.find(r => (!r.skill || r.skill === "momm") && okLink(r))?.destination;
      if (dest) { custom_dirs.push(path.dirname(dest)); installations.push({ target: "custom", custom_dir: path.dirname(dest), installer, skills: rowSkills }); }
    }
  }
  if (!targets.length && !custom_dirs.length) return null;
  directory(dir);
  // Synchronous installers share the updater's exclusive claim. Their link
  // results remain visible if this receipt phase is refused or interrupted.
  const claim = path.join(dir, 'update.active'), token = randomUUID();
  let fd;
  try { fd = fs.openSync(claim, 'wx', 0o600); }
  catch { throw new Error('Another update claim is active; installation receipt was not changed. Finish or recover the update, then repeat this explicit install.'); }
  try {
  fs.writeFileSync(fd, JSON.stringify({pid:process.pid, token, started:new Date().toISOString()}));
  if (fs.existsSync(path.join(dir, 'transaction.json'))) throw new Error('An update transaction appeared; installation receipt was not changed.');
  const previous = readLock(root, false);
  const scopes = [...(previous?.installations || [])];
  for (const operation of installations) {
    const same = scopes.find(s => s.target === operation.target && s.custom_dir === operation.custom_dir);
    if (same) { same.skills = [...new Set([...same.skills, ...operation.skills])]; if (operation.installer === "install.mjs") same.installer = operation.installer; }
    else scopes.push(operation);
  }
  // A later install adds explicitly successful harnesses, not newly detected ones.
  const observed = current(root);
  const retainVerified = previous?.current?.verified
    && ['version', 'commit', 'dispatcher_sha256', 'updater_sha256', 'protocol_sha256'].every(k => previous.current[k] === observed[k])
    && !git(root, 'status', '--porcelain', '--untracked-files=no');
  const lock = { ...previous, schema: "momm-lock/1", repo_root: root,
    channel: previous?.channel || "stable", installer: previous?.installer === "install.mjs" ? previous.installer : installer,
    skills: [...new Set([...(previous?.skills || []), ...skills])],
    installations: scopes,
    targets: [...new Set([...(previous?.targets || []), ...targets])],
    custom_dirs: [...new Set([...(previous?.custom_dirs || []), ...custom_dirs])],
    current: { ...(retainVerified ? previous.current : {}), ...observed }, installed_at: new Date().toISOString() };
  writeJSON(path.join(dir, "momm.lock"), lock);
  atomic(path.join(dir, "update.mjs"), fs.readFileSync(ENTRY));
  // Retain the (builtins-only) inventory helper too: a rollback to a release older than the helper restores
  // a checkout without it, and the completion inventory then reads this copy (1.16.1 lifecycle gate).
  const helper = path.join(path.dirname(ENTRY), "installations.mjs");
  if (fs.existsSync(helper)) atomic(path.join(dir, "installations.mjs"), fs.readFileSync(helper));
  return { lock: path.join(dir, "momm.lock"), recovery: path.join(dir, "update.mjs"), targets: lock.targets };
  } finally {
    fs.closeSync(fd);
    try { if (regular(claim, true) && readJSON(claim).token === token) fs.unlinkSync(claim); }
    catch (error) { process.stderr.write(`MOMM install claim needs inspection: ${safeText(error.message)}\n`); }
  }
}
export function updateCheckDisabled(env = process.env) {
  return ["NO_UPDATE_CHECK", "MOMM_NO_UPDATE_CHECK", "DO_NOT_TRACK"].some(k => {
    const v = String(env[k] || "").toLowerCase(); return v !== "" && v !== "0" && v !== "false";
  });
}
// Release versions stay strict x.y.z (VERSION); installed CLIs may report a
// prerelease, which ranks below its own stable and otherwise compares identifier
// by identifier (semver 11.4). Anything else is not comparable: never "newer".
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
export function newer(a, b) {
  const ma = SEMVER.exec(String(a ?? "")), mb = SEMVER.exec(String(b ?? ""));
  if (!ma || !mb) return false;
  for (let i = 1; i <= 3; i++) if (ma[i] !== mb[i]) return Number(ma[i]) > Number(mb[i]);
  if (!ma[4] || !mb[4]) return Boolean(mb[4]) && !ma[4];
  const pa = ma[4].split("."), pb = mb[4].split(".");
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return false;
    if (pb[i] === undefined) return true;
    if (pa[i] === pb[i]) continue;
    const na = /^\d+$/.test(pa[i]), nb = /^\d+$/.test(pb[i]);
    if (na && nb) return Number(pa[i]) > Number(pb[i]);
    if (na !== nb) return nb; // numeric identifiers rank below alphanumeric ones
    return pa[i] > pb[i];
  }
  return false;
}
export async function manifest(fetcher = fetch) {
  const res = await fetcher(MANIFEST_URL, { signal: AbortSignal.timeout(5000), redirect: "error" });
  if (!res.ok) throw new Error(`Release manifest unavailable (HTTP ${res.status}); nothing installed.`);
  const body = await res.text();
  if (Buffer.byteLength(body) > 1024 * 1024) throw new Error("Release manifest exceeds 1 MiB");
  const m = JSON.parse(body);
  if (!VERSION.test(m.momm)) throw new Error("Invalid manifest version");
  return m;
}
// The checkout version may identify unpublished development. Only its explicit,
// sealed stable fallback is eligible for notices or the signed updater. This is
// metadata selection, not signature verification; staging still verifies trust.
export function publishedVersion(m) {
  if (!Object.hasOwn(m, 'momm_development')) return m.momm;
  const d = m.momm_development;
  if (!d || typeof d !== 'object' || Array.isArray(d) ||
      Object.keys(d).sort().join(',') !== 'notes_path,stable,version' ||
      d.stable !== m.momm || !VERSION.test(d.version) || !VERSION.test(d.stable) ||
      !newer(d.version, d.stable) || d.notes_path !== `momm/references/release-${d.version}.md`)
    throw new Error('Invalid development version metadata');
  const release = (m.momm_releases || []).find(r => r.version === d.stable);
  if (!release || release.tag !== `momm-${d.stable}` || !SHA.test(release.sha256 || '') ||
      release.legacy_unsigned || release.hash_covers !== 'git-tree-blobs-excluding-versions/1' ||
      (m.momm_releases || []).some(r => r.version === d.version))
    throw new Error('Development version is not an eligible release target');
  return d.stable;
}
export function checkoutVersion(m) { publishedVersion(m); return m.momm_development?.version??m.momm; }
export async function dailyCheck(installed, { stream = false, root, env = process.env, fetcher = fetch, now = Date.now() } = {}) {
  if (stream || updateCheckDisabled(env)) return null;
  let claim, fd;
  try {
    const cacheDir = root ? stateDir(root) : path.join(os.homedir(), ".cache", "momm");
    directory(cacheDir);
    if (root && readLock(root, false)?.channel === "pinned") return null;
    claim = path.join(cacheDir, "version-check.active");
    if (regular(claim, true)) {
      let owner;
      try { owner = readJSON(claim); } catch {}
      if (Number.isInteger(owner?.pid) && owner.pid > 0) {
        try { process.kill(owner.pid, 0); }
        catch (e) { if (e.code === "ESRCH") fs.unlinkSync(claim); }
      } else if (Date.now() - fs.statSync(claim).mtimeMs > 60_000) {
        // Recover the legacy empty claim, or a crash between creation and
        // writing its owner. Never steal a recently created or live claim.
        fs.unlinkSync(claim);
      }
    }
    try { fd = fs.openSync(claim, "wx", 0o600); }
    catch { return null; }
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid }));
    const cache = path.join(cacheDir, "version-check.json");
    if (regular(cache, true)) {
      const c = readJSON(cache);
      // Cache stores notice delivery too: no repeated line on each invocation.
      if (now - c.checked_at < 864e5 && c.installed === installed) return null;
    }
    // Claim the day's check before the request, so concurrent runs do not chatter.
    writeJSON(cache, { checked_at: now, installed });
    const m = await manifest(fetcher);
    const published = publishedVersion(m);
    return newer(published, installed) ? published : null;
  } catch { return null; }
  finally { if (fd !== undefined) { fs.closeSync(fd); try { fs.unlinkSync(claim); } catch {} } }
}
export function provenance(root) {
  let bytes = {};
  try { bytes = { dispatcher_sha256: hash(fs.readFileSync(path.join(root, "momm/scripts/multi-review.mjs"))), updater_sha256: hash(fs.readFileSync(path.join(root, "momm/scripts/update.mjs"))), protocol_sha256: hash(fs.readFileSync(path.join(root, "momm/SKILL.md"))), executable_hash_covers: "installed_file_bytes" }; } catch {}
  try {
    const c = current(root), lock = readLock(root, false);
    return { dispatcher_sha256: c.dispatcher_sha256, protocol_sha256: c.protocol_sha256,
      updater_sha256: c.updater_sha256,
      executable_hash_covers: "installed_file_bytes", release_commit: c.commit,
      release_verified: Boolean(lock?.current?.verified && lock.current.commit === c.commit && lock.current.dispatcher_sha256 === c.dispatcher_sha256 && lock.current.updater_sha256 === c.updater_sha256 && lock.current.protocol_sha256 === c.protocol_sha256 && !git(root, "status", "--porcelain", "--untracked-files=no")) };
  } catch { return { ...bytes, release_verified: false }; }
}
export function parse(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (["--dry-run", "--apply", "--rollback", "--yes", "--accept-protocol", "--help", "--check-all", "--json"].includes(a)) o[a.slice(2).replaceAll("-", "_")] = true;
    else if (["--version", "--channel", "--repo", "--release-claim"].includes(a)) {
      const value = argv[++i]; if (!value || value.startsWith("--")) throw new Error(`Missing value for ${a}`);
      o[a.slice(2).replaceAll("-", "_")] = value;
    } else throw new Error(`Unknown update option: ${a}. No auto-update option exists.`);
  }
  // A6b: releasing a stale claim is its own explicit step, never part of an update or a recovery.
  if (o.release_claim !== undefined && Object.keys(o).some(k => !["release_claim", "repo"].includes(k))) throw new Error("--release-claim removes one stale update claim and does nothing else; combine it only with --repo");
  if (o.version && !VERSION.test(o.version)) throw new Error("Use an exact x.y.z release version");
  if (o.channel && !["stable", "pinned", "main"].includes(o.channel)) throw new Error("Channel must be stable, pinned or main");
  if ([o.dry_run, o.apply, o.rollback].filter(Boolean).length > 1) throw new Error("Choose only one of --dry-run, --apply or --rollback");
  if (o.rollback && (o.channel || o.version)) throw new Error("Rollback uses the locally retained receipt, not a channel or version");
  if (o.yes && !o.apply && !o.rollback) throw new Error("--yes requires --apply or --rollback");
  if (o.json && !o.check_all) throw new Error("--json is only available with --check-all");
  if (o.check_all && (o.dry_run || o.apply || o.rollback || o.version || o.channel || o.yes || o.accept_protocol)) throw new Error("--check-all is a read-only report; combine it only with --json and --repo");
  return o;
}
// Digest of every tracked blob, including mode and path, except the manifest
// containing this digest. Git blobs avoid CRLF/checkout-filter differences.
export function treeHash(root, ref) {
  const listing = run("git", ["ls-tree", "-rz", "--full-tree", ref], root);
  const h = createHash("sha256");
  for (const line of listing.split("\0").filter(Boolean)) {
    const m = /^(\d+) (\w+) ([a-f0-9]+)\t([\s\S]+)$/.exec(line);
    if (!m) throw new Error("Invalid git tree listing");
    const [, mode, type, oid, name] = m;
    if (name === "versions.json") continue;
    if (type !== "blob" || mode === "120000") throw new Error("Release packages must not contain symlinks or submodules");
    const bytes = run("git", ["cat-file", "blob", oid], root, { encoding: null });
    h.update(`${mode} ${name}\0${bytes.length}\0`); h.update(bytes); h.update("\0");
  }
  return h.digest("hex");
}
export function signingEnv(input = process.env) {
    const env = { ...input };
    for (const k of Object.keys(env)) if (/^(GIT_|GITSIGN_|SIGSTORE_|COSIGN_|TUF_)/.test(k.toUpperCase())) delete env[k];
    // gitsign reads `git config --get-regexp .*` itself. Override that input,
    // including local/template config, so custom trust roots cannot enter here.
    const nullFile = process.platform === "win32" ? "NUL" : "/dev/null";
    Object.assign(env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: nullFile, GIT_CONFIG: nullFile });
    return env;
}
export function verifySignature(root, ref, channel) {
  try {
    run("gitsign", ["verify-tag", "--certificate-identity", SIGNER,
      "--certificate-oidc-issuer", ISSUER, "--certificate-github-workflow-repository", "marroccofella/skills",
      "--certificate-github-workflow-ref", "refs/heads/main", ref], root, { timeout: 120_000, env: signingEnv() });
  } catch (e) {
    const missing = e.code === "ENOENT";
    const hint = process.platform === "darwin" ? "With your approval: brew install gitsign." : "Install gitsign with your approval from https://github.com/sigstore/gitsign#installation.";
    throw Object.assign(new Error(missing
      ? `gitsign_missing: gitsign is unavailable; no signature check was performed. ${hint} Never bypass verification.`
      : `signature_unverified: verification did not succeed; stop. Check the verifier diagnostic and network access, not GitHub's bad_cert/Unverified badge. That badge is not a gitsign verdict. ${e.message}`), { code: missing ? "gitsign_missing" : "signature_unverified" });
  }
}
// A clone with local changes is never updated, stashed, reset or overwritten. Refusing is the easy
// half; the person also has to be able to get unstuck (field report, 20 September 2026). So the
// refusal names the files, says when MOMM's own files were edited (what runs today is then not the
// signed release), and gives the safe choices as commands the OWNER runs. It changes nothing.
export function localChanges(root) {
  const raw = git(root, "status", "--porcelain=v1", "-z", "--untracked-files=all");
  if (!raw) return [];
  const fields = raw.split("\0").filter(Boolean), changes = [];
  for (let i = 0; i < fields.length; i++) {
    // The git() helper trims its output, so a first record such as " M path" arrives as "M path".
    const record = /^([ MADRCUT?!]{2}) ([^]*)$/.exec(fields[i]) ?? /^([MADRCUT?!]) ([^]*)$/.exec(fields[i]);
    if (!record) continue;
    const code = record[1].padStart(2), file = record[2];
    if (code[0] === "R" || code[0] === "C") i++; // the next field is the old name
    changes.push({ path: file, state: code === "??" ? "untracked" : code.includes("D") ? "deleted" : code.includes("A") ? "added" : "modified" });
  }
  return changes;
}
function clean(root) {
  const changes = localChanges(root);
  if (!changes.length) return;
  const label = p => safeText(p).replace(/[^A-Za-z0-9._\/ -]/g, "?").slice(0, 160);   // shown, never run
  const shown = changes.slice(0, 12).map(c => `  ${c.state.padEnd(9)} ${label(c.path)}`);
  const more = changes.length > 12 ? [`  ... and ${changes.length - 12} more (git status lists them all)`] : [];
  const edited = changes.filter(c => c.state !== "untracked" && /^momm\//.test(c.path));
  const stamp = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const lines = [
    "Checkout has local changes or untracked files, so nothing was updated. MOMM will never stash, overwrite, reset or discard them.",
    "", ...shown, ...more, "",
    ...(edited.length ? [`${edited.length} of these are MOMM's own files. While they are edited, what this harness runs is NOT the signed release it claims to be.`, ""] : []),
    "Safe ways forward. You choose and you run them; MOMM runs none of these:",
    "  1. Keep the changes on a branch of their own (nothing is lost, the update can then proceed):",
    `       git -C "<this clone>" switch -c local/momm-changes-${stamp}`,
    `       git -C "<this clone>" add -A && git -C "<this clone>" commit -m "my local MOMM changes"`,
    `       git -C "<this clone>" switch --detach ${safeText(git(root, "rev-parse", "HEAD")).slice(0, 40)}`,
    "     then run the update again. Your changes stay on that branch; compare them with the new release afterwards.",
    "  2. Copy the files somewhere outside this clone, restore the clone yourself, then run the update again.",
    "  3. Leave this clone exactly as it is and prepare the new release in a separate verified folder (bootstrap guide: --prepare).",
    "If you did not make these changes, find out who did before choosing: another tool or session may be working in this clone.",
  ];
  throw Object.assign(new Error(lines.join("\n")), { code: "local_changes", changes });
}
// R8 (1.17.1; field report, 3 October 2026): installing 1.17.0 failed at the checkout on a leftover
// .git/index.lock (empty, six days old, no Git process running), after the transaction had been staged
// and partly replayed. A lock is now reported before anything starts. Nothing here removes one, and the
// age is shown, never judged: an old lock can belong to a command that is still running.
// index and HEAD belong to this working tree; the others are shared when the clone is a linked worktree.
const CHECKOUT_LOCKS = ["index.lock", "HEAD.lock"], SHARED_LOCKS = ["config.lock", "shallow.lock", "packed-refs.lock"];
export function gitLocks(root, { checkoutOnly = false } = {}) {
  const [own, common = own] = git(root, "rev-parse", "--git-dir", "--git-common-dir").split(/\r?\n/).map(d => path.resolve(root, d));
  const candidates = CHECKOUT_LOCKS.map(name => path.join(own, name));
  if (!checkoutOnly) {
    candidates.push(...SHARED_LOCKS.map(name => path.join(common, name)));
    // A ref name may not end in .lock, so any such file under refs is a lock. Loose refs only: a small walk.
    const pending = [...new Set([own, common])].map(d => path.join(d, "refs"));
    while (pending.length) {
      const at = pending.pop();
      let entries; try { entries = fs.readdirSync(at, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (entry.isDirectory()) pending.push(path.join(at, entry.name));
        else if (entry.name.endsWith(".lock")) candidates.push(path.join(at, entry.name));
      }
    }
  }
  const locks = [];
  for (const file of candidates) { try { locks.push({ file, modified: fs.lstatSync(file).mtimeMs }); } catch { /* no such lock */ } }
  return locks;
}
// `retry` is the sentence naming what to run once the lock is gone (recovery names its own command).
export function refuseGitLocks(root, retry, options) {
  const locks = gitLocks(root, options);
  if (!locks.length) return;
  const since = ms => { const s = Math.max(0, Math.floor(ms / 1000)), [unit, size] = [["day", 86400], ["hour", 3600], ["minute", 60], ["second", 1]].find(([, n]) => s >= n) ?? ["second", 1], n = Math.floor(s / size); return `${n} ${unit}${n === 1 ? "" : "s"}`; };
  // At most eight are named, to keep the message short. The rest are counted, and step 2 says that repeating
  // the command names them (gate review of 1.17.1): "the files named above" alone left them unmentioned.
  const now = Date.now(), one = locks.length === 1, hidden = Math.max(0, locks.length - 8);
  const shown = locks.slice(0, 8).map(l => `  ${safeText(l.file)}   last written ${since(now - l.modified)} ago (${new Date(l.modified).toISOString()})`);
  const lines = [
    "Git lock found in the skills clone, so nothing was changed. MOMM never removes a Git lock.",
    ...shown, ...(hidden ? [`  ... and ${hidden} more, not shown here`] : []),
    "Git keeps a lock while one of its commands works in this clone, and a command that crashed leaves its lock behind. The age does not prove a lock is stale.",
    "1. Close editors and Git tools that have this clone open, then list the Git processes that are running:",
    process.platform === "win32" ? '     tasklist /FI "IMAGENAME eq git.exe"' : "     pgrep -lx git",
    `2. Only if it lists none, ${one ? "remove that one file yourself" : "remove only the files named above yourself"}.${hidden ? ` Locks not shown here (${hidden}) are named when you repeat the command.` : ""}`,
    `3. ${retry}`,
  ];
  throw Object.assign(new Error(lines.join("\n")), { code: "git_lock_present", locks });
}
const POLICY_PATHS = ["momm/SKILL.md", "momm/scripts/multi-review.mjs", "momm/roles", ":(glob)**/.reviewrules", ":(glob)**/*persona*"];
function policyDiff(root, from, to) {
  // Dispatcher contains default rules and the route-to-role defaults; the role briefs themselves
  // (persona text and the loophole checklist) live in momm/roles since 1.17. Show whole diffs rather
  // than claiming a heuristic extraction detects every policy change.
  return run("git", ["diff", "--no-ext-diff", "--no-textconv", from, to, "--", ...POLICY_PATHS], root);
}
// S8 (1.17.1): the consent gate showed only the full diff, which for a release runs to hundreds of lines.
// A short list is printed first: the protocol files that changed and, for momm/SKILL.md, its headings.
// A heading is "changed" when the text under it (up to the next heading) differs; a renamed heading
// shows as one removed and one added. ATX headings (# to ######) outside fenced code only. This is a
// reading aid: it decides nothing, the full diff still follows and the gate is unchanged.
// Gate review of 1.17.1. Fences follow Markdown's rule: an open fence is closed only by the same mark, at
// least as long, with nothing but spaces or tabs after it (```js inside a block does not close it), and a
// backtick line with a backtick after the mark opens nothing. The texts under a repeated heading are kept
// apart, in order, and compared one by one: joined into one string they could compare equal by accident.
// Sections that only changed places compared equal one by one, so the list could read as "nothing changed":
// they are now listed as "(order of sections)" under changed.
export function headingChanges(before, after) {
  const sections = text => {
    const found = new Map(), order = [];
    let heading = "(text before the first heading)", body = [], fence = null;
    const close = () => { order.push(heading); found.set(heading, [...(found.get(heading) ?? []), body.join("\n")]); };
    for (const line of String(text ?? "").split(/\r?\n/)) {
      const mark = /^ {0,3}(`{3,}|~{3,})([^]*)$/.exec(line);
      if (fence) { if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !/[^ \t]/.test(mark[2])) fence = null; }
      else if (mark && !(mark[1][0] === "`" && mark[2].includes("`"))) fence = mark[1];
      else if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line)) { close(); heading = line.trim(); body = []; continue; }
      body.push(line);
    }
    close();
    return { found, order };
  };
  const old = sections(before), now = sections(after), text = JSON.stringify;
  // Order is compared over the headings both sides have the same number of times: one added, removed or
  // repeated a different number of times is listed by name already.
  const kept = h => old.found.has(h) && now.found.has(h) && old.found.get(h).length === now.found.get(h).length;
  const moved = text(old.order.filter(kept)) !== text(now.order.filter(kept));
  return { added: [...now.found.keys()].filter(h => !old.found.has(h)), removed: [...old.found.keys()].filter(h => !now.found.has(h)),
    changed: [...[...now.found.keys()].filter(h => old.found.has(h) && text(old.found.get(h)) !== text(now.found.get(h))), ...(moved ? ["(order of sections)"] : [])] };
}
export function policySummary(root, from, to) {
  // A label cut to fit ends with three dots, so a shortened path or heading is never taken for the whole of it.
  const label = text => { const plain = safeText(text).replace(/\s+/g, " "); return plain.length > 120 ? `${plain.slice(0, 117)}...` : plain; }, words = { A: "added", D: "removed" };
  const fields = run("git", ["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-status", "-z", from, to, "--", ...POLICY_PATHS], root).split("\0").filter(Boolean);
  const files = [];
  for (let i = 0; i + 1 < fields.length; i += 2) files.push({ state: words[fields[i][0]] || "changed", path: fields[i + 1] });
  const capped = (rows, limit) => [...rows.slice(0, limit), ...(rows.length > limit ? [`    ... and ${rows.length - limit} more (see the full diff)`] : [])];
  const lines = ["Protocol change summary (a reading aid; the full diff follows):", `  Protocol files changed: ${files.length}`,
    ...capped(files.map(f => `    ${f.state.padEnd(8)} ${label(f.path)}`), 30)];
  const skill = files.find(f => f.path === "momm/SKILL.md");
  if (skill) {
    // Read only where the diff says the file exists (gate review of 1.17.1). The side it is absent from is
    // empty: all added, or all removed. A side that exists and cannot be read stops the command; a failed
    // read used to count as an empty file, and two of them as "none added, removed or changed".
    const blob = (ref, absent) => absent ? "" : run("git", ["show", `${ref}:momm/SKILL.md`], root);
    const h = headingChanges(blob(from, skill.state === "added"), blob(to, skill.state === "removed"));
    const rows = ["added", "removed", "changed"].flatMap(kind => h[kind].map(text => `    ${kind.padEnd(8)} ${label(text)}`));
    lines.push("  momm/SKILL.md headings (changed: the text under the heading differs):", ...(rows.length ? capped(rows, 40) : ["    none added, removed or changed"]));
  } else lines.push("  momm/SKILL.md: not changed.");
  return lines.join("\n");
}
function nulRecords(raw) {
  if (!raw) return [];
  if (!raw.endsWith("\0") || raw.includes("\uFFFD")) throw new Error("Unrecognized Git path listing");
  const records = raw.slice(0, -1).split("\0");
  if (records.some(record => !record)) throw new Error("Empty Git path record");
  return records;
}

function checkedGitPath(name) {
  const parts = name.split("/");
  if (parts.some(p => !p || p === "." || p === ".." || p.toLowerCase() === ".git")) {
    throw new Error("Ambiguous Git path");
  }
  if (process.platform === "win32" && parts.some(p => /[ .]$|[\\:<>"|?*\x00-\x1f]|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(p))) {
    throw new Error("Ambiguous Windows path");
  }
  return parts;
}

const ignoreFileName = name => name.split("/").at(-1);
const isIgnoreFile = name => ignoreFileName(name).toLowerCase() === ".gitignore";
const collisionKey = name => name.normalize("NFC").toLowerCase();

// Compare paths, not private file contents. Git supplies the target ignore semantics in a
// disposable worktree containing only verified ignore rules. The installed Git
// directory and configuration supply the excludes which persist across checkout.
export function assertIgnoredFilesPreserved(root, objects, before, target) {
  if (!COMMIT.test(before) || !COMMIT.test(target)) throw new Error("Invalid preservation reference");
  if (before === target) return;
  try {
    const changed = nulRecords(run("git", ["diff", "--no-renames", "--name-only", "-z", before, target], objects));
    if (!changed.some(isIgnoreFile)) return;
    const ignored = nulRecords(run("git", ["ls-files", "--others", "--ignored", "--exclude-standard", "-z"], root));
    if (!ignored.length) return;
    const gitDir = git(root, "rev-parse", "--absolute-git-dir");
    const ignoreCase = git(root, "config", "--bool", "--default", "false", "--get", "core.ignoreCase") === "true";
    const configuredExcludes = run("git", ["config", "--path", "--default", "", "--get", "core.excludesFile"], root).replace(/\r?\n$/, "");
    const ignoreConfig = configuredExcludes && !path.isAbsolute(configuredExcludes)
      ? ["-c", `core.excludesFile=${path.resolve(root, configuredExcludes)}`] : [];
    const rules = [];
    const targetPaths = new Set();
    const targetNonDirectories = new Set();
    for (const entry of nulRecords(run("git", ["ls-tree", "-r", "-t", "-z", target], objects))) {
      const row = /^(\d{6}) (blob|tree|commit) ([a-f0-9]{40,64})\t([^]*)$/.exec(entry);
      if (!row) throw new Error("Unrecognized target tree record");
      const [, mode, kind, oid, name] = row;
      const parts = checkedGitPath(name);
      targetPaths.add(collisionKey(name));
      if (kind !== "tree") targetNonDirectories.add(collisionKey(name));
      if (ignoreFileName(name) === ".gitignore" || (ignoreCase && isIgnoreFile(name))) {
        if (kind !== "blob" || !["100644", "100755"].includes(mode) || parts.at(-1) !== ".gitignore") {
          throw new Error("Target ignore rule is not an unambiguous regular file");
        }
        rules.push({ parts, oid });
      }
    }
    for (const name of ignored) {
      // Git represents an ignored nested repository as a directory path ending in /.
      // Preserve that spelling for check-ignore, but compare the directory itself for collisions.
      const relative = name.endsWith("/") ? name.slice(0, -1) : name;
      const parts = checkedGitPath(relative);
      if (targetPaths.has(collisionKey(relative))) throw new Error("A private path overlaps the target tree");
      for (let depth = 1; depth < parts.length; depth++) {
        if (targetNonDirectories.has(collisionKey(parts.slice(0, depth).join("/")))) {
          throw new Error("A private path overlaps a target file or submodule");
        }
      }
    }
    const tempRoot = fs.realpathSync(os.tmpdir());
    const view = fs.mkdtempSync(path.join(tempRoot, "momm-ignore-check-"));
    try {
      for (const { parts, oid } of rules) {
        const file = path.join(view, ...parts);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, run("git", ["cat-file", "blob", oid], objects, { encoding: null }), { flag: "wx" });
      }
      const stillIgnored = new Set(nulRecords(run("git", [
        `--git-dir=${gitDir}`, `--work-tree=${view}`, ...ignoreConfig, "check-ignore", "--no-index", "-z", "--stdin",
      ], view, { input: Buffer.from(ignored.join("\0") + "\0") })));
      if (stillIgnored.size !== ignored.length || ignored.some(name => !stillIgnored.has(name))) {
        throw new Error("The target ignore rules would expose a private path");
      }
    } finally {
      const resolved = fs.realpathSync(view);
      if (resolved !== view || path.dirname(resolved) !== tempRoot || !path.basename(resolved).startsWith("momm-ignore-check-")) {
        throw new Error("Unexpected ignore-check directory");
      }
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  } catch {
    // Git diagnostics can contain private path names. Do not put them in updater logs.
    throw new Error("Ignore rules change and MOMM could not verify that local ignored files stay private. Refusing checkout of the requested version. If retrying recovery, keep the journal and follow the private-ledger instructions in the update guide.");
  }
}

function checkout(root, commit) {
  if (!COMMIT.test(commit)) throw new Error("Invalid recovery commit");
  assertIgnoredFilesPreserved(root, root, git(root, "rev-parse", "HEAD"), commit);
  git(root, "-c", "core.hooksPath=", "checkout", "--no-overwrite-ignore", "--detach", commit);
}
function assertInstalled(root, expected) {
  if (git(root, "rev-parse", "HEAD") !== expected.commit || current(root).version !== expected.version) throw new Error("Checkout changed during harness replay; refusing to claim installation success.");
  clean(root);
}
// 1.17.3: a refused replay repeats what the installer said about each row it did not link, so the person is
// sent to the cause (a command not found on PATH, one that did not answer, a path that already exists).
// The text comes from a child process: control characters are removed and it is bounded.
function replaySaid(rows, where = r => ` ${r.skill ? `for ${r.skill} ` : ""}on ${r.target ?? "an unnamed target"}`) {
  const said = [...new Set(rows.filter(r => !okLink(r)).map(r => safeText(`${r.status ?? "no status"}${where(r)}${r.detail ? `: ${r.detail}` : ""}`).replace(/\s+/g, " ").trim().slice(0, 300)))];
  return said.length ? `the installer reported ${said.slice(0, 4).join("; ")}` : "";
}
export function replayResult(result) {
  if (result.error || result.signal || ![0, 1].includes(result.status)) throw new Error(`Installer replay failed before a complete result: ${result.error ? safeText(result.error.message).slice(0, 300) : result.signal ? `killed by ${result.signal}` : `exit ${result.status}`}`);
  let output;
  try { output = JSON.parse(result.stdout); } catch { throw new Error('Installer replay returned no complete JSON result'); }
  if (!Array.isArray(output.results) || output.installation?.error) throw new Error('Installer replay did not preserve its installation receipt');
  // The repository installer reports every target through `links` and names the harness command once, on the
  // target: each link row carries it, or the note about a silent command below was never printed for one
  // (gate review of 1.17.3).
  const rows = output.results.flatMap(r => r.links ? r.links.map(l => ({ ...l, target: r.target, ...(r.command ? { command: r.command } : {}) })) : [r]);
  // A global inventory conflict must not interrupt an otherwise verified scoped
  // replay or undo its receipt. The updater reports it after the transaction.
  if (result.status === 1 && !(output.inventory?.upgrade?.complete === false && rows.length && rows.every(okLink))) throw new Error(`Installer replay failed; inventory is not its sole failure${replaySaid(rows) && `: ${replaySaid(rows)}`}`);
  return rows;
}
function reinstall(root, lock, log = () => {}) {
  if (!Array.isArray(lock.installations) || !lock.installations.length) throw new Error("Receipt lacks per-harness installation scopes; rerun the original explicit installer.");
  for (const scope of lock.installations) {
    if (!["install.mjs", "momm/scripts/install.mjs"].includes(scope.installer) || !Array.isArray(scope.skills) || scope.skills.some(s => !/^[A-Za-z0-9._-]+$/.test(s)) || !(TARGETS.has(scope.target) || (scope.target === "custom" && path.isAbsolute(scope.custom_dir || "")))) throw new Error("Invalid per-harness installation scope");
    const args = [path.join(root, scope.installer)];
    if (scope.installer === "install.mjs") args.push("--skills", scope.skills.join(","));
    if (scope.target === "custom") args.push("--custom-dir", scope.custom_dir); else args.push("--target", scope.target);
    const result = spawnSync(process.execPath, args, {cwd:root,encoding:'utf8',shell:false,windowsHide:true,timeout:180_000,maxBuffer:32*1024*1024});
    const rows = replayResult(result);
    for (const skill of scope.skills) if (!rows.some(r => r.target === scope.target && (r.skill || "momm") === skill && okLink(r) && (scope.target !== "custom" || path.resolve(r.destination || "") === path.join(scope.custom_dir, skill)))) {
      // 1.17.3: the refusal is the same; it now ends with the installer's reason. An installer from before
      // 1.17.3 (a rollback replays the older release's own) says "not installed" for a command that only
      // took more than five seconds to print its version, so that case is named too.
      const mine = rows.filter(r => r.target === scope.target && (!r.skill || r.skill === skill)), said = replaySaid(mine, () => "");
      const hint = mine.some(r => r.status === "skipped") ? " Check that the harness command is on PATH and answers --version, then repeat the command; an installer older than 1.17.3 also reports a command that took more than 5 seconds to answer as not installed." : "";
      throw new Error(`Harness replay did not verify ${skill} for ${scope.target}: ${said || "the installer returned no result for it"}.${hint}`);
    }
    // A command that was found but did not print its version in time is linked, and the installer says so.
    for (const note of new Set(rows.filter(r => r.target === scope.target && okLink(r) && r.command?.state === "unresponsive").map(r => r.command.detail))) log(`Note: ${String(note).slice(0, 300)}; it was found on PATH, so its link was made and verified.`);
  }
}
// ---- --check-all: one read-only report over skill, reviewer CLIs and review history ----
// Self-contained copies (this file must not import from the checkout): the
// reviewer list, npm package names and fixed update commands match
// update-clock.mjs / setup-ui.mjs; the package-manager path fragments are the
// ones setup-ui.mjs detectInstallation refuses to update through npm.
export const REVIEWER_CLIS = Object.freeze(["codex", "claude", "gemini", "copilot", "grok", "antigravity"]);
export const NPM_PACKAGES = Object.freeze({ codex: "@openai/codex", claude: "@anthropic-ai/claude-code", gemini: "@google/gemini-cli", copilot: "@github/copilot" });
export const UPDATE_COMMANDS = Object.freeze({ codex: "npm install -g @openai/codex@latest", claude: "claude update", gemini: "npm install -g @google/gemini-cli@latest", copilot: "copilot update", grok: "grok update", antigravity: "agy update" });
export const MANAGED_PATH = /\/(\.volta|scoop|chocolatey|\.asdf|\.local\/share\/mise)\//i;
const MANAGER_NAMES = { ".volta": "volta", scoop: "scoop", chocolatey: "chocolatey", ".asdf": "asdf", ".local/share/mise": "mise" };
const NOT_INSTALLED = /is not recognized as an internal or external command|command not found|no such file or directory|enoent/i;
// Keeps a prerelease suffix (1.2.3-beta.1) so an installed prerelease is never mistaken for its stable.
const semver = text => String(text ?? "").match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?/)?.[0] || null;
// The installer's own location is used only by its real path, and only when that lies outside the
// working directory (--check-all runs from inside a reviewed project) and the clone (gate-3 review of
// 1.17.0); otherwise the bare name goes to the resolver, which applies the same rule to PATH.
export function cliBinary(cli, { env = process.env, platform = process.platform, home = os.homedir(), cwd = process.cwd(), project = CLONE_ROOT } = {}) {
  const verified = (local, bare) => (fs.existsSync(local) && updaterAbsolute(local, cwd, { platform, project })) || bare;
  if (cli === "antigravity") {
    const local = platform === "win32" && env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "agy", "bin", "agy.exe") : path.join(home, ".local", "bin", "agy");
    return verified(local, "agy");
  }
  if (cli === "grok") return verified(path.join(home, ".grok", "bin", platform === "win32" ? "grok.exe" : "grok"), "grok");
  return cli;
}
// PATH walk mirroring setup-ui.mjs detectInstallation, reduced to what
// --check-all reports: where the launcher is and whether a package manager owns it.
export function locateBinary(command, { env = process.env, platform = process.platform } = {}) {
  const candidates = [];
  if (path.isAbsolute(command)) candidates.push(command);
  else {
    const pathValue = Object.entries(env).find(([key]) => key.toLowerCase() === "path")?.[1] || "";
    for (const directory of pathValue.split(platform === "win32" ? ";" : ":").filter(Boolean)) {
      for (const extension of platform === "win32" ? [".exe", ".cmd", ".bat"] : [""]) candidates.push(path.join(directory.replace(/^"|"$/g, ""), command + extension));
    }
  }
  for (const candidate of candidates) {
    try {
      if (!fs.statSync(candidate).isFile()) continue;
      if (platform !== "win32") { try { fs.accessSync(candidate, fs.constants.X_OK); } catch { continue; } }
      let resolved = candidate; try { resolved = fs.realpathSync(candidate); } catch {}
      const hit = [candidate, resolved].map(p => MANAGED_PATH.exec(p.replaceAll("\\", "/"))).find(Boolean);
      return { path: candidate, package_manager_owned: Boolean(hit), manager: hit ? MANAGER_NAMES[hit[1].toLowerCase()] || hit[1] : null };
    } catch {}
  }
  return { path: null, package_manager_owned: false, manager: null };
}
// Only constant arguments reach this (--version, update --check --stable --json).
// The Windows shell is needed for npm's .cmd shims, so the executable path is
// quoted whenever cmd.exe would otherwise read part of it as syntax: not only
// whitespace but & | < > ^ ( ) and the other delimiters (<profile>\A&B\grok.exe).
// A path cannot contain a double quote on Windows. cmd.exe expands %VAR% even
// inside quotes, so an absolute .exe (the only absolute form cliBinary returns
// on Windows) is started directly, with no shell at all; only a bare name or a
// .cmd/.bat shim still needs cmd.exe. cmd.exe also searches the working
// directory BEFORE PATH, and --check-all is run from inside reviewed projects:
// NoDefaultCurrentDirectoryInExePath stops a planted claude.cmd from running.
const WIN_SHELL_META = /[\s&|<>^()%!"'`,;=@[\]{}~$]/;
export function captureExec(command, args, { timeout = 20_000, cwd, env: sourceEnv = process.env } = {}) {
  const win = process.platform === "win32", shell = win && !(path.isAbsolute(command) && /\.exe$/i.test(command));
  const env = win ? { ...sourceEnv, NoDefaultCurrentDirectoryInExePath: "1" } : sourceEnv;
  // POSIX (1.17 A1 follow-up): --check-all runs from inside a reviewed project, so a bare CLI name is
  // resolved outside it (and outside the clone) first; a copy found only there reads as not installed.
  if (!win) { try { command = resolveTool(command, cwd || process.cwd(), { env }); } catch (error) { return { code: -1, stdout: "", stderr: "", error }; } }
  // An absolute Windows path is started directly (below), so it is held to the same rule first.
  else if (path.isAbsolute(command)) { try { command = resolveTool(command, cwd || process.cwd(), { env }); } catch (error) { return { code: -1, stdout: "", stderr: "", error }; } }
  const p = spawnSync(shell && WIN_SHELL_META.test(command) ? `"${command}"` : command, args, { cwd, env, encoding: "utf8", shell: shell ? systemTool("cmd.exe") : false, windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 });
  return { code: p.error ? -1 : p.status, stdout: p.stdout || "", stderr: p.stderr || "", error: p.error || null };
}
const notInstalled = r => !r || r.error?.code === "ENOENT" || r.code === 127 || (r.code !== 0 && NOT_INSTALLED.test(`${r.stderr}\n${r.stdout}`));
// Reads the first review log found among `dirs` (a string or list; the report
// says which file was used). Records that are not objects, carry no object
// reviewer_status, or have an unparseable timestamp are skipped, never fatal.
// The project's review log under the 1.17 evidence-location rule (evidence-location.mjs), copied here
// because the updater must not import from the checkout it replaces; evidence-location.test.mjs pins
// the two to the same answer. <dir>/.ensemble_reviews by default; with MOMM_EVIDENCE_HOME, the folder
// <home>/<first 32 hex of sha256(project real path)>. null where the resolver would refuse (relative
// home, unresolvable project, or a location inside the project by either spelling): nothing is read
// then, and never the in-project folder instead.
export function reviewLogFor(dir, env = process.env) {
  const project = path.resolve(dir), chosen = env?.MOMM_EVIDENCE_HOME;
  if (chosen === undefined || chosen === null || chosen === "") return path.join(project, ".ensemble_reviews", "review-log.jsonl");
  if (typeof chosen !== "string" || !path.isAbsolute(chosen)) return null;
  const win = process.platform === "win32";
  const realOf = p => String(win ? fs.realpathSync.native(p) : fs.realpathSync(p));
  const realLocation = p => {
    const tail = [];
    for (let cursor = p; ;) {
      try { return path.join(realOf(cursor), ...tail); }
      catch (error) {
        if(error?.code!=='ENOENT')return null;
        try { fs.lstatSync(cursor); return null; } catch (inspection) { if(inspection?.code!=='ENOENT')return null; }
        const parent = path.dirname(cursor);
        if (parent === cursor) return null;
        tail.unshift(path.basename(cursor)); cursor = parent;
      }
    }
  };
  const within = (base, candidate) => { const key = q => (win ? q.toLowerCase() : q), rel = path.relative(key(base), key(candidate)); return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel)); };
  let projectReal; try { projectReal = realOf(project); } catch { return null; }
  const folder = path.join(path.resolve(chosen), createHash("sha256").update(projectReal).digest("hex").slice(0, 32)), folderReal = realLocation(folder);
  if (!folderReal || [project, projectReal].some(p => within(p, folder) || within(p, folderReal))) return null;
  // Keep this self-contained copy aligned with evidence-location.mjs. POSIX
  // realpath need not fold case; only inspected directory identities can do so.
  if(!win){
    try{
      const identity=fs.statSync(projectReal,{bigint:true});
      if(!identity.isDirectory()||typeof identity.dev!=='bigint'||typeof identity.ino!=='bigint'||identity.ino<=0n)return null;
      let cursor=folderReal;
      for(let depth=0;;depth++){
        if(depth>=1024)return null;
        let stat;
        try{stat=fs.statSync(cursor,{bigint:true});}catch(error){if(error?.code!=='ENOENT')return null;}
        if(stat){
          if(!stat.isDirectory()||typeof stat.dev!=='bigint'||typeof stat.ino!=='bigint'||stat.ino<=0n)return null;
          if(stat.dev===identity.dev&&stat.ino===identity.ino)return null;
        }
        const parent=path.dirname(cursor);if(parent===cursor)break;cursor=parent;
      }
    }catch{return null;}
  }
  return path.join(folder, "review-log.jsonl");
}
export function lastSuccessfulReviews(dirs, env = process.env) {
  const searched = [].concat(dirs).map(d => reviewLogFor(d, env)).filter(Boolean), latest = Object.create(null);
  let file = searched[0] ?? null, text, runs = 0;
  for (const candidate of searched) { try { text = fs.readFileSync(candidate, "utf8"); file = candidate; break; } catch {} }
  if (text === undefined) return { file, searched, runs, routes: latest, present: false };
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    let entry; try { entry = JSON.parse(raw); } catch { continue; }
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || entry.event || !entry.timestamp) continue;
    if (!entry.reviewer_status || typeof entry.reviewer_status !== "object" || Array.isArray(entry.reviewer_status)) continue;
    const at = Date.parse(entry.timestamp);
    if (!Number.isFinite(at)) continue;
    runs++;
    for (const [route, status] of Object.entries(entry.reviewer_status)) {
      if (status !== "success") continue;
      if (!latest[route] || at > Date.parse(latest[route].timestamp)) latest[route] = { timestamp: entry.timestamp, run_id: entry.run_id || null };
    }
  }
  return { file, searched, runs, routes: latest, present: true };
}
export async function checkAll(root, lock, dependencies = {}) {
  const exec = dependencies.exec || captureExec, fetcher = dependencies.fetcher || fetch, env = dependencies.env || process.env;
  const platform = dependencies.platform || process.platform, home = dependencies.home || os.homedir(), cwd = dependencies.cwd || process.cwd();
  const report = { schema: "momm-check-all/1", checked_at: new Date().toISOString(), repo_root: root,
    skill: { installed: lock.current?.version || null, published: null, channel: lock.channel, update_available: null, release_verified: Boolean(lock.current?.verified), error: null },
    installations: { targets: [...(lock.targets || [])], custom_dirs: [...(lock.custom_dirs || [])], scopes: (lock.installations || []).map(s => ({ target: s.target, custom_dir: s.custom_dir || null, skills: s.skills || ["momm"] })) },
    reviews: lastSuccessfulReviews([...new Set([cwd, root].map(d => path.resolve(d)))], env), clis: [] };
  try {
    const m = await (dependencies.manifest || manifest)(fetcher);
    report.skill.published = publishedVersion(m);
    report.skill.update_available = SEMVER.test(report.skill.published || "") && SEMVER.test(report.skill.installed || "") ? newer(report.skill.published, report.skill.installed) : null;
  }
  catch (e) { report.skill.error = safeText(e.message).slice(0, 200); }
  const npmLatest = async cli => {
    const url = `https://registry.npmjs.org/${NPM_PACKAGES[cli].replace("/", "%2f")}/latest`;
    const res = await fetcher(url, { signal: AbortSignal.timeout(5000), redirect: "error", headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.text();
    if (Buffer.byteLength(body) > 1024 * 1024) throw new Error("registry response exceeds 1 MiB");
    const v = semver(JSON.parse(body).version); if (!v) throw new Error("no version in registry reply"); return v;
  };
  for (const cli of REVIEWER_CLIS) {
    const binary = cliBinary(cli, { env, platform, home, cwd }), location = locateBinary(binary, { env, platform });
    const row = { cli, binary, installed: null, latest: null, latest_source: NPM_PACKAGES[cli] ? "npm registry" : cli === "grok" ? "grok update --check --stable --json" : "unknown (no check-only command)", update_available: null,
      path: location.path, package_manager_owned: location.package_manager_owned, manager: location.manager,
      update_command: location.package_manager_owned ? `update through ${location.manager}` : UPDATE_COMMANDS[cli], last_successful_review: report.reviews.routes[cli] || null, error: null };
    const fail = message => { const m = safeText(message).replace(/\s+/g, " ").trim().slice(0, 200); row.error = row.error ? `${row.error}; ${m}` : m; };
    const v = await exec(binary, ["--version"], { timeout: 20_000 });
    if (notInstalled(v)) row.installed = "not installed";
    else {
      row.installed = (v.code === 0 && (semver(v.stdout) || semver(v.stderr))) || "unknown";
      // "unknown" is never silent: a timeout, spawn failure or non-zero exit is reported beside it.
      if (row.installed === "unknown") fail(v.code === 0 ? "--version printed no version" : v.error ? `--version failed: ${v.error.message || v.error.code || "spawn error"}` : `--version exited ${v.code}: ${v.stderr || v.stdout}`);
    }
    try {
      if (NPM_PACKAGES[cli]) row.latest = await npmLatest(cli);
      else if (cli === "grok" && row.installed !== "not installed") {
        const p = await exec(binary, ["update", "--check", "--stable", "--json"], { timeout: 20_000 });
        if (p.code !== 0) throw new Error(`grok update --check exited ${p.code}`);
        const j = JSON.parse(p.stdout);
        row.latest = semver(j.latestVersion) || "unknown"; if (typeof j.updateAvailable === "boolean") row.update_available = j.updateAvailable;
      } else row.latest = "unknown";
    } catch (e) { row.latest = "unknown"; fail(e.message); }
    if (row.update_available === null && SEMVER.test(row.installed || "") && SEMVER.test(row.latest || "")) row.update_available = newer(row.latest, row.installed);
    report.clis.push(row);
  }
  return report;
}
export function checkAllTable(report) {
  const pad = (s, n) => String(s ?? "").padEnd(n);
  const s = report.skill, lines = [];
  lines.push(`MOMM skill      installed ${s.installed || "unknown"}   published ${s.published || (s.error ? `unavailable (${s.error})` : "unknown")}   channel ${s.channel}   ${s.update_available === true ? "update available" : s.update_available === false ? "current" : "not compared"}`);
  lines.push(`Install scopes  harness targets: ${report.installations.targets.join(", ") || "none"}   custom dirs: ${report.installations.custom_dirs.join(", ") || "none"}`);
  lines.push(`Review log      ${report.reviews.present ? `${report.reviews.file} (${report.reviews.runs} run${report.reviews.runs === 1 ? "" : "s"})` : `${report.reviews.file} (not found)`}`);
  lines.push("");
  const widths = [12, 15, 12, 40, 20, 26];
  lines.push([pad("CLI", widths[0]), pad("Installed", widths[1]), pad("Latest", widths[2]), pad("Latest source", widths[3]), pad("Owner", widths[4]), pad("Last successful review", widths[5]), "Update command"].join(" "));
  for (const r of report.clis) {
    const owner = r.path ? (r.package_manager_owned ? `${r.manager} (package manager)` : "self / npm") : "-";
    const flag = r.update_available === true ? " *" : "";
    lines.push([pad(r.cli, widths[0]), pad(`${r.installed}${flag}`, widths[1]), pad(r.latest, widths[2]), pad(r.latest_source + (r.error ? ` (${r.error})` : ""), widths[3]), pad(owner, widths[4]), pad(r.last_successful_review?.timestamp || "never", widths[5]), r.installed === "not installed" ? "-" : r.update_command].join(" "));
  }
  lines.push("", "* update available. Nothing was installed; every update needs its explicit command.");
  return lines.join("\n");
}
// A6b (1.17 drill rehearsal, run 36635871345): an updater killed mid-transaction leaves update.active.
// exclusive() never steals it, because PIDs are reused. This explicit step removes that one claim only
// when the caller names its exact token (printed by the refusal) and the recorded PID is not running:
// process.kill(pid, 0) must fail with ESRCH; EPERM means the process exists. Nothing else changes.
export function releaseClaim(dir, token, { kill = (pid, signal) => process.kill(pid, signal) } = {}) {
  const file = path.join(dir, "update.active");
  if (!regular(file, true)) throw new Error(`No update claim exists at ${file}; nothing was changed.`);
  const inspected = fs.lstatSync(file), bytes = fs.readFileSync(file);
  const unconfirmed = reason => new Error(`Update claim ${file} cannot be confirmed: ${reason}. It was kept and nothing was changed; inspect it yourself.`);
  let claim = null;
  try { claim = JSON.parse(bytes.toString("utf8")); } catch { /* reported below */ }
  if (!claim || typeof claim !== "object" || Array.isArray(claim)) throw unconfirmed("it is unreadable or incomplete");
  if (typeof claim.token !== "string" || claim.token !== token) throw new Error(`Update claim ${file} carries a different token; nothing was changed. Use the exact token printed by the refusal that named this claim.`);
  if (!Number.isSafeInteger(claim.pid) || claim.pid <= 0) throw unconfirmed("it records no valid process id");
  let running = true, code = null;
  try { kill(claim.pid, 0); } catch (error) { code = error?.code ?? null; running = code !== "ESRCH"; }
  if (running) throw new Error(`Process ${claim.pid} named by update claim ${file} is still running${code ? ` or cannot be checked (${code})` : ""}; nothing was changed. Let it finish, or confirm and stop it yourself, then retry.`);
  // The claim must be exactly the one inspected: never remove a claim that was replaced meanwhile.
  const changed = () => new Error(`Update claim ${file} changed while it was inspected; nothing was removed.`);
  if (!regular(file, true) || !fs.readFileSync(file).equals(bytes)) throw changed();
  // Unlinking by path after that comparison left a gap in which a replacement claim could be removed (final
  // review of 1.17.0). The claim is first moved to a private name in one atomic step, and only what was
  // moved is examined: the inspected file (same inode, same bytes) is removed; anything else is put back,
  // and link() never overwrites a claim that was made in the meantime.
  const moved = `${file}.${randomUUID()}.release`;
  fs.renameSync(file, moved);
  let same = false;
  try { const now = fs.lstatSync(moved); same = now.isFile() && !now.isSymbolicLink() && now.ino === inspected.ino && fs.readFileSync(moved).equals(bytes); } catch { same = false; }
  if (!same) {
    // A volume without hard links (FAT, exFAT) refuses link() itself: an exclusive copy puts the claim back with
    // the same promise, never over a claim made meanwhile. rename() is never used: it would replace such a claim.
    const putBack = () => { try { fs.linkSync(moved, file); } catch (error) { if (error?.code === "EEXIST") throw error; fs.copyFileSync(moved, file, fs.constants.COPYFILE_EXCL); } };
    try { putBack(); } catch { throw new Error(`Update claim ${file} changed while it was released and another claim now stands there; the file that was moved aside is kept at ${moved}. Nothing else was changed; inspect both.`); }
    fs.unlinkSync(moved);
    throw changed();
  }
  fs.unlinkSync(moved);
  return { file, pid: claim.pid, token: claim.token, started: String(claim.started ?? "unknown").slice(0, 64) };
}
async function consent(o, message) {
  if (o.yes) return;
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("No interactive terminal. Review --dry-run, then explicitly use --apply --yes (and --accept-protocol when required).");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { if ((await rl.question(`${message} Type yes: `)).trim() !== "yes") throw new Error("Cancelled; checkout unchanged."); }
  finally { rl.close(); }
}
function exclusive(dir, action) {
  directory(dir);
  const file = path.join(dir, "update.active");
  let fd;
  // Reading a dead PID and then unlinking is not atomic: two claimants can
  // delete one another's newly acquired lock. Never automatically steal a claim.
  if (regular(file, true)) {
    // Offer the token-confirmed release (A6b) only for a readable claim with a plain token, so nothing
    // read from the file is ever pasted into a command line.
    let token = null, pending = true;
    try { const held = readJSON(file); if (typeof held?.token === "string" && /^[A-Za-z0-9-]{8,128}$/.test(held.token)) token = held.token; } catch { /* torn or unreadable claim */ }
    try { pending = regular(path.join(dir, "transaction.json"), true); } catch { /* unsafe journal: still recovery */ }
    const retry = pending ? `Then retry recovery: ${recoveryCommand(dir)}` : "Then repeat the command that was refused.";
    throw new Error(`Existing update claim: ${file}. Preserved even if its PID appears dead. Independently confirm no updater is running, then ` + (token
      ? `release only this claim (refused while its recorded PID is running; transaction.json and momm.lock are not touched):\nnode "${recoveryUpdater(dir)}" --release-claim ${token}\n${retry}`
      : `remove only this unreadable claim yourself; preserve transaction.json and momm.lock. ${retry}`));
  }
  try { fd = fs.openSync(file, "wx", 0o600); } catch { throw new Error(`Another update may be active. Inspect ${file}; do not remove it while its process is running.`); }
  const token = randomUUID();
  try { fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, started: new Date().toISOString() })); }
  catch (error) { fs.closeSync(fd); throw error; } // Preserve incomplete claims for explicit recovery.
  return Promise.resolve().then(action).finally(() => {
    fs.closeSync(fd);
    try { if (regular(file, true) && readJSON(file).token === token) fs.unlinkSync(file); }
    catch (error) { process.stderr.write(`MOMM update claim cleanup needs inspection: ${safeText(error.message)}\n`); }
  });
}
// The updater a printed command names (final review of 1.17.0): the copy retained in the state folder, which
// recordInstall and every update keep there, outside the checkout, as recovery needs; or, when none was
// retained (an install interrupted before it copied one), this updater, so a command never names a missing
// file. One helper for the refusal and the release, so the two sentences cannot drift.
function recoveryUpdater(dir) {
  const retained = path.join(dir, "update.mjs");
  try { if (regular(retained, true)) return retained; } catch { /* unsafe: name this updater instead */ }
  return ENTRY;
}
const recoveryCommand = dir => `node "${recoveryUpdater(dir)}" --rollback --yes`;
export async function update(argv, dependencies = {}) {
  const o = parse(argv), log = dependencies.log || (s => process.stdout.write(`${safeText(s)}\n`));
  if (o.help) { log("MOMM update: [--dry-run | --apply | --rollback] [--version x.y.z] [--channel stable|pinned|main] [--accept-protocol] [--yes]\n             --check-all [--json]   Report skill version, every reviewer CLI's installed/latest version, install scopes and last successful review per route (read-only; contacts the release manifest and npm registry).\n             --release-claim <token>   Remove one stale update.active claim whose recorded PID is not running (exact token required; nothing else changes).\nDefault: manifest + changelog only. No automatic updates. Recovery: node <git-dir>/momm/update.mjs --rollback --yes"); return; }
  const siblingLock = path.join(path.dirname(ENTRY), "momm.lock");
  const start = o.repo || (fs.existsSync(siblingLock) ? readJSON(siblingLock).repo_root : path.resolve(path.dirname(ENTRY), "../.."));
  const root = repoRoot(start), dir = stateDir(root);
  if (o.release_claim !== undefined) {
    // Needs no valid receipt: a crash may have left the installation half-way.
    const released = releaseClaim(dir, o.release_claim, dependencies);
    // The claim is already gone: an unsafe journal must not hide that, and still means recovery (as in exclusive()).
    let pending = true;
    try { pending = regular(path.join(dir, "transaction.json"), true); } catch { /* unsafe journal: still recovery */ }
    log(`Released update claim ${released.file} (pid ${released.pid}, token ${released.token}, started ${released.started}); that process is not running. transaction.json and momm.lock were not changed.\n`
      + (pending ? `An interrupted update needs recovery: ${recoveryCommand(dir)}` : "No interrupted transaction is recorded; repeat the command that was refused."));
    return released;
  }
  const lock = readLock(root);
  const lockFile = path.join(dir, "momm.lock"), journalFile = path.join(dir, "transaction.json");
  const installer = dependencies.reinstall || reinstall;
  const inventoryAtCompletion = dependencies.inventory || (expected => {
    const currentHelper = path.join(root, 'momm', 'scripts', 'installations.mjs');
    const retainedHelper = path.join(dir, 'installations.mjs');
    const helper = fs.existsSync(currentHelper) ? currentHelper : retainedHelper;
    if (!fs.existsSync(helper)) throw new Error('Installation inventory unavailable; this checkout was restored but all active harness versions remain unverified.');
    const result = spawnSync(process.execPath, [helper, '--expect', expected, ...lock.custom_dirs.flatMap(p => ['--custom-dir', p])], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30_000, maxBuffer: 2_000_000 });
    log(result.stdout || 'Installation inventory produced no report.');
    if (result.status !== 0) throw new Error('Installation version conflict or inventory failure: inspect the inventory above. No other active copy was overwritten. The retained signed checkout and receipt are preserved.');
  });
  if (o.check_all) {
    if (!o.json) log(`Network: GET ${MANIFEST_URL} and the npm registry "latest" documents for codex/claude/gemini/copilot; grok update --check runs locally. Release information only; nothing is installed or changed.`);
    const report = await checkAll(root, lock, dependencies);
    report.pending_recovery = regular(journalFile, true); // the same check rollback applies to the journal
    log(o.json ? JSON.stringify(report, null, 2) : checkAllTable(report) + (report.pending_recovery ? "\nAn interrupted update needs recovery: run the retained update.mjs --rollback --yes." : ""));
    return report;
  }
  if (o.rollback) return exclusive(dir, async () => {
    const lock = readLock(root);
    const journal = regular(journalFile, true) ? readJSON(journalFile) : null;
    const savedPrevious = journal?.before || lock.previous;
    // Explicit installations added since an update still belong to the user.
    // Roll back code, not that recorded scope; replay must verify every scope.
    const previous = savedPrevious ? { ...savedPrevious, installations:lock.installations,
      targets:lock.targets, custom_dirs:lock.custom_dirs, skills:lock.skills, installer:lock.installer } : null;
    if (!previous?.current?.commit || !SHA.test(previous.current.tree_sha256 || "")) throw new Error("No retained, hashed previous installation exists. Nothing changed.");
    // R8: recovery is the way out of a broken state, so only the two locks its checkout cannot work with stop
    // it, before the journal is written or anything is replayed; a pending transaction is left as it is.
    refuseGitLocks(root, `Then retry recovery: ${recoveryCommand(dir)}`, { checkoutOnly: true });
    clean(root);
    const actualHead = git(root, "rev-parse", "HEAD");
    if (![lock.current.commit, previous.current.commit, journal?.candidate, journal?.from?.commit].filter(Boolean).includes(actualHead)) throw new Error("An unrelated checkout is active. Restore the interrupted update checkout yourself before recovery; MOMM will not replace it.");
    if (treeHash(root, previous.current.commit) !== previous.current.tree_sha256) throw new Error("Retained rollback object failed integrity verification");
    log(`Offline rollback to ${previous.current.version}, commit ${previous.current.commit}; original harnesses: ${previous.targets.join(", ") || "custom"}. No release download.`);
    await consent(o, "Restore this installation?");
    assertIgnoredFilesPreserved(root, root, actualHead, previous.current.commit);
    if (!journal) writeJSON(journalFile, { schema: "momm-transaction/1", before: previous, from: lock.current, stage: "rollback" });
    // Secure the inventory helper before the checkout below removes it: an older release has none, and a
    // receipt written by an older updater retained none (1.16.1 lifecycle gate, runs 36354776934, 36358518929).
    const liveHelper = path.join(root, "momm", "scripts", "installations.mjs");
    if (fs.existsSync(liveHelper)) atomic(path.join(dir, "installations.mjs"), fs.readFileSync(liveHelper));
    checkout(root, previous.current.commit);
    installer(root, previous, log);
    assertInstalled(root, previous.current);
    writeJSON(lockFile, { ...previous, current: { ...previous.current, ...current(root) }, previous: null, recovered_at: new Date().toISOString() });
    fs.unlinkSync(journalFile);
    // Say the rollback finished before the harness inventory runs: the inventory may still refuse.
    log("Rollback verified. Recovery command remains available outside the checkout.");
    inventoryAtCompletion(previous.current.version);
  });
  if (fs.existsSync(journalFile)) throw new Error("An interrupted update needs recovery. Run the retained update.mjs --rollback --yes before another update.");
  if (o.channel && !o.apply && !o.dry_run && !o.version) {
    await exclusive(dir, async () => {
      if (fs.existsSync(journalFile)) throw new Error('An interrupted update needs recovery before changing channels.');
      writeJSON(lockFile, { ...readLock(root), channel: o.channel });
    });
    log(`Channel saved: ${o.channel}. Installed code and protocol unchanged.`); return;
  }
  const channel = o.channel || lock.channel;
  if (channel === 'main' && o.version) throw new Error('The main channel cannot be combined with an explicit release version. Choose stable or pinned.');
  // R8: a preview or an update stops on any Git lock in the clone before the first request, so nothing is
  // fetched or staged for a transaction that could not finish.
  if (o.apply || o.dry_run) refuseGitLocks(root, "Then repeat the command that was refused.");
  log(`Network: GET ${MANIFEST_URL} (release information only).`);
  const m = await (dependencies.manifest || manifest)();
  const published = publishedVersion(m), version = o.version || published;
  if (m.momm_development && version === m.momm_development.version) throw new Error('Unpublished development is not an update target. No code fetched.');
  log(`Installed ${lock.current.version}; published ${published}; channel ${channel}.`);
  for (const r of (m.momm_releases || []).filter(r => VERSION.test(r.version) && newer(r.version, lock.current.version) && !newer(r.version, version))) {
    log(`${r.version}: ${(r.changes || []).map(safeText).join("\n  ")}`);
  }
  if (!o.apply && !o.dry_run) { log("No code fetched or installed. Next: update --dry-run, then explicitly update --apply. Agents must stop and ask; never self-apply."); return; }
  if (channel === "pinned" && !o.version) throw new Error("Pinned channel: specify --version x.y.z. No code fetched.");
  if (channel === 'stable' && !o.version && newer(lock.current.version, version)) throw new Error('Published manifest names an older version. Downgrades require an explicit --version x.y.z; no code fetched.');
  const release = (m.momm_releases || []).find(r => r.version === version);
  if (channel !== "main" && (!release || release.tag !== `momm-${version}` || !SHA.test(release.sha256 || "") || release.hash_covers !== "git-tree-blobs-excluding-versions/1")) throw new Error("This release has no verifiable signed-package metadata. Legacy unsigned releases cannot be installed by the updater.");
  const ref = channel === "main" ? "refs/heads/main" : `refs/tags/${release.tag}`;
  log(`Network: fetch ${REMOTE}, ${ref}, into temporary staging only. Signature check contacts Sigstore trust/log services. No provider credentials or project source are sent.`);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "momm-update-"));
  try {
    // gitsign discovers a normal .git directory; a bare staging repo is not
    // supported by its repository opener. Fetch objects only: do not check out
    // or execute candidate files before signature and package verification.
    git(temp, "init");
    const candidateRef = channel === "main" ? "refs/momm/candidate" : `refs/tags/${release.tag}`;
    git(temp, "fetch", "--no-tags", dependencies.remote || REMOTE, `${ref}:${candidateRef}`);
    const commit = git(temp, "rev-parse", `${candidateRef}^{commit}`);
    let signedTag = release?.tag;
    if (channel === "main") {
      signedTag = `momm-main-${commit}`;
      log(`Network: fetch ${REMOTE}, refs/tags/${signedTag}. An unsigned development head is not installable.`);
      git(temp, "fetch", "--no-tags", dependencies.remote || REMOTE, `refs/tags/${signedTag}:refs/tags/${signedTag}`);
      if (git(temp, "rev-parse", `${signedTag}^{commit}`) !== commit) throw new Error("Signed development checkpoint does not match main");
    }
    (dependencies.verifySignature || verifySignature)(temp, signedTag, channel);
    const candidateManifest = JSON.parse(git(temp, "show", `${commit}:versions.json`));
    const digest = treeHash(temp, commit);
    if (channel !== "main" && (candidateManifest.momm !== version || digest !== release.sha256)) throw new Error("Signed tag version or package SHA-256 does not match the manifest; checkout unchanged.");
    // Import the installed objects only into staging, so even --dry-run leaves
    // the real checkout, refs, installation links and receipt unchanged.
    git(temp, "fetch", "--no-tags", root, `${git(root, "rev-parse", "HEAD")}:refs/momm/installed`);
    log("Files that would change across this shared skills clone (including sibling skills):\n" + run("git", ["diff", "--no-ext-diff", "--no-textconv", "--name-status", "refs/momm/installed", commit], temp));
    const diff = policyDiff(temp, "refs/momm/installed", commit);
    if (diff) log(policySummary(temp, "refs/momm/installed", commit));
    log(`Protocol / default-rules / persona diff (full dispatcher diff for conservative coverage):\n${diff || "No policy changes."}`);
    log(`Would replay saved installation scopes: ${JSON.stringify(lock.installations)}. Existing project .reviewrules files are not rewritten.`);
    if (o.dry_run) { log("Preview complete. No installed files, refs, links or receipt changed."); return; }
    if (diff && !o.accept_protocol) throw new Error("Policy changed: inspect the diff and explicitly pass --accept-protocol. --yes never bypasses this gate.");
    await consent(o, `Install ${channel === "main" ? commit : version} and relink the saved harnesses?`);
    await exclusive(dir, async () => {
      if (fs.existsSync(journalFile)) throw new Error('An interrupted update appeared during preview; recover before applying.');
      refuseGitLocks(root, "Then repeat the command that was refused."); // one may have appeared during the preview
      clean(root);
      const installedCommit = git(temp, "rev-parse", "refs/momm/installed");
      if (git(root, "rev-parse", "HEAD") !== installedCommit) throw new Error("Checkout changed during preview; repeat the update.");
      assertIgnoredFilesPreserved(root, temp, installedCommit, commit);
      if (JSON.stringify(readLock(root)) !== JSON.stringify(lock)) throw new Error("Installation receipt changed during preview; repeat the update.");
      const before = { ...lock, previous: null, current: { ...lock.current, ...current(root), tree_sha256: treeHash(root, "HEAD") } };
      // Retain a stable local reference; Git GC must not discard rollback data.
      git(root, "update-ref", "refs/momm/rollback", before.current.commit);
      atomic(path.join(dir, "update.mjs"), fs.readFileSync(ENTRY));
      const inventoryHelper = path.join(root, 'momm', 'scripts', 'installations.mjs');
      if (fs.existsSync(inventoryHelper)) atomic(path.join(dir, 'installations.mjs'), fs.readFileSync(inventoryHelper));
      writeJSON(journalFile, { schema: "momm-transaction/1", before, candidate: commit, stage: "prepared" });
      try {
        git(root, "fetch", "--no-tags", temp, `${commit}:refs/momm/verified`);
        if (git(root, 'rev-parse', 'refs/momm/verified') !== commit) throw new Error('Verified release reference was not promoted');
        git(root, 'fsck', '--connectivity-only', commit);
        checkout(root, commit);
        installer(root, lock, log);
        assertInstalled(root, { commit, version: candidateManifest.momm });
        const next = { ...lock, channel, previous: before,
          current: { ...current(root), tree_sha256: digest, verified: true, signer: SIGNER }, updated_at: new Date().toISOString() };
        writeJSON(lockFile, next);
        fs.unlinkSync(journalFile);
        log(`Signed checkout verified at ${next.current.version}; active-harness inventory follows. Rollback: node "${path.join(dir, "update.mjs")}" --rollback --yes`);
      } catch (e) {
        // Never overwrite concurrent edits on the way back, either.
        try {
          clean(root);
          if (![commit, before.current.commit].includes(git(root, "rev-parse", "HEAD"))) throw new Error("Concurrent unrelated checkout detected; recovery will not overwrite it.");
          if (git(root, 'rev-parse', 'HEAD') !== before.current.commit) checkout(root, before.current.commit);
          installer(root, before, log); assertInstalled(root, before.current); writeJSON(lockFile, before); fs.unlinkSync(journalFile);
        }
        catch (recovery) { throw new Error(`${e.message}\nAutomatic recovery incomplete: ${recovery.message}\nRetained recovery: node "${path.join(dir, "update.mjs")}" --rollback --yes`); }
        throw new Error(`${e.message}\nPrevious installation restored; update not applied.`);
      }
    });
    inventoryAtCompletion(candidateManifest.momm);
  } finally {
    // temp is a directory created by this invocation; never accept user paths.
    if (path.dirname(temp) === os.tmpdir() && path.basename(temp).startsWith("momm-update-")) fs.rmSync(temp, { recursive: true, force: true });
  }
}
function isEntrypoint() {
  try { return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY); }
  catch { return false; } // An import may have an unrelated/non-file argv[1].
}
if (isEntrypoint()) {
  update(process.argv.slice(2)).catch(e => { process.stderr.write(`MOMM update stopped: ${safeText(e.message)}\n`); process.exitCode = 1; });
}
