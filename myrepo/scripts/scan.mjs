// myrepo's privacy and secret scanner. One policy, applied to everything git would push: files on
// disk, staged content, every version in the outgoing history, commit messages and generated docs.
//
// Two rules hold everywhere:
//   1. A scan always finishes. Findings are collected, never returned early, so a local path (which
//      --allow-paths may waive) can never hide a credential (which nothing may waive).
//   2. What cannot be read is refused, never skipped.
// Node 18+ standard library only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const MB = 1024 * 1024;
export const MAX_FILE_BYTES = 100 * MB; // GitHub rejects anything larger, so it is refused here first.
const BATCH_BYTES = 64 * MB;

// ---------------------------------------------------------------- file names

const SECRET_NAME = /^(?:\.env(?:\..+)?|\.npmrc|[._]netrc|\.pgpass|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)(?!.*\.pub$).*|.*\.(?:pem|key|pfx|p12|keystore|jks|ppk))$/i;
const ENV_TEMPLATE = /^\.env\.(?:.+\.)?(?:example|sample|template|dist)$/i;
const baseName = (file) => String(file).split(/[\\/]/).pop();
export const isEnvTemplate = (file) => ENV_TEMPLATE.test(baseName(file));
// A template such as .env.example is meant to be published; its contents are still scanned.
export const isSecretFile = (file) => SECRET_NAME.test(baseName(file)) && !isEnvTemplate(file);

// ------------------------------------------------------------- file contents

const WORD = "(?:api[_-]?key|access[_-]?key|secret|passwd|password|passphrase|private[_-]?key|token|bearer|(?<![A-Za-z])pwd)";
// NAME = "value", "name": "value", 'name' => 'value', name := `value`, name: string = "value", and the
// escaped quotes of a notebook or a JSON-encoded script. Every repeat is bounded to keep this linear.
const QUOTED = new RegExp(WORD + "[\\w.-]{0,64}\\\\{0,3}[\"'`]?\\]?\\s{0,8}(:\\s{0,4}\\w{1,24}\\s{0,4})?(=>|:=|[:=])\\s{0,8}(\\\\{0,3})([\"'`])([^\\r\\n\"'`]{8,4096}?)\\\\{0,3}\\4", "gi");
// NAME=value and name: value, one per line, in configuration, shell and prose files. In source code an
// unquoted right-hand side is an expression, so those files are left to the quoted rule.
const UNQUOTED = new RegExp("^[ \\t]*(?:[-*>][ \\t]+)?(?:(?:export|set|env|arg)[ \\t]+)?[\"'`$]?[\\w.:-]{0,80}?" + WORD + "(?:[_-]?\\d{1,3})?[\"'`]?[ \\t]{0,8}[:=][ \\t]{0,8}([^\\s\"'`#;,<>]{8,4096})[ \\t]*(?:[#;].*)?\\r?$", "gim");
const XML_VALUE = new RegExp("<[\\w.:-]{0,64}?" + WORD + "[\\w.-]{0,32}>\\s{0,8}([^<\\s]{8,4096})\\s{0,8}</", "gi");
const BEARER = /\bbearer[ \t]+([A-Za-z0-9._~+/-]{20,4096}=*)/gi;
// A plain NAME = "value" counts on sight. The rarer spellings also turn up in prose about code, so
// those need a letter and a digit.
const realQuoted = ([, typed, operator, escape, quote, value]) => looksReal(value)
  && ((!typed && operator.length === 1 && !escape && quote !== "`") || (/[A-Za-z]/.test(value) && /\d/.test(value)));
const realBearer = ([, value]) => (looksRandom(value) || /[0-9a-f]{32}/i.test(value)) && !isExpression(value)
  && (!value.startsWith("eyJ") || /^[\w-]+\.[\w-]+\.[\w-]{20,}$/.test(value)); // a whole signed token, not a fragment
const URL_LOGIN = /\b[a-z][a-z0-9+.-]{1,20}:\/\/([^\s:@/"'`<>]{0,64}):([^\s@/"'`<>]{3,256})@([^\s/:"'`<>]{1,255})/gi;
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]{2,12} ){0,3}PRIVATE KEY(?: BLOCK)?-----/;
// Provider formats, recognisable whatever the variable is called.
const TOKEN_SHAPE = new RegExp("(?<![A-Za-z0-9_-])(?:" + [
  "gh[pousr]_[A-Za-z0-9]{30,255}", "github_pat_[A-Za-z0-9_]{22,255}", "glpat-[A-Za-z0-9_-]{20,64}",
  "sk-(?:ant|proj|svcacct)-[A-Za-z0-9_-]{20,255}", "sk-[A-Za-z0-9]{32,255}", "xai-[A-Za-z0-9]{32,255}", "hf_[A-Za-z0-9]{30,64}",
  "(?:AKIA|ASIA)[0-9A-Z]{16}", "AIza[0-9A-Za-z_-]{35}", "[sr]k_live_[A-Za-z0-9]{16,255}", "npm_[A-Za-z0-9]{36}",
  "xox[abeoprs]-[A-Za-z0-9-]{16,255}",
].join("|") + ")(?![A-Za-z0-9])", "g");
const SLACK_HOOK = /hooks\.slack\.com\/services\/T[A-Z0-9]{6,}\/B[A-Z0-9]{6,}\/[A-Za-z0-9]{20,}/;

const PLACEHOLDER = /^[<[]?(?:fixture|example|sample|test|sentinel|allowed|forbidden|redacted|hidden|dummy|placeholder|wrong[-_ ]?local|provider[-_ ]?scoped|not[-_ ]?a[-_ ]?secret|change[-_ ]?(?:me|it)|replace[-_ ]?(?:me|this|with)|your(?:[-_ ]|password|token|key|secret))/i;
const SYNTHETIC = /CANARY|MUST_NOT_ESCAPE|^(.)\1+$/i;
const mixed = (text) => /[a-z]/.test(text) && /[A-Z]/.test(text) && /\d/.test(text);
// A long unbroken run of both cases and digits is random, whatever word comes before it.
const looksRandom = (value) => (value.match(/[A-Za-z0-9+/]{20,}/g) || []).some(mixed);
// A documentation token is made of runs (abcdef…, 123456…, xxxxxx) and words such as EXAMPLE. Take those
// out: if nothing was there, or random characters remain, the token is real.
function isSyntheticToken(token) {
  const body = token.replace(/^(?:sk-[a-z]+-|[sr]k_live_|github_pat_|[A-Za-z]{2,5}[-_])/, "");
  let rest = "", run = body.slice(0, 1);
  const end = () => { if (run.length < 6) rest += run; };
  for (let i = 1; i < body.length; i++) {
    const step = body[i].toLowerCase().charCodeAt(0) - body[i - 1].toLowerCase().charCodeAt(0);
    const before = run.length > 1 ? run[1].toLowerCase().charCodeAt(0) - run[0].toLowerCase().charCodeAt(0) : step;
    if ((step === 0 || step === 1) && step === before) run += body[i]; else { end(); run = body[i]; }
  }
  end();
  rest = rest.replace(/example|sample|placeholder|redacted|dummy|fake/gi, "");
  return rest !== body && !looksRandom(rest);
}
const isExpression = (value) => /\$\{|\$\(|\{\{|\{[\w.[\]]*\}|%[A-Za-z_]\w*%|\$[A-Z_]{3,}|^\$[A-Za-z_]|^[\w.]+\(.*\)$/.test(value);
function looksReal(raw) {
  const value = String(raw || "").trim();
  if (value.length < 8 || /\s/.test(value) || SYNTHETIC.test(value) || isExpression(value)) return false;
  if (PLACEHOLDER.test(value) && !looksRandom(value)) return false;
  // Passwords may contain $ ( ) { }. So do code and regular expressions, so ask those for more.
  if (/[$}{()]/.test(value)) return /[A-Za-z]/.test(value) && /\d/.test(value) && !/[\\|]|\?[:=!]|=>|\[/.test(value);
  return true;
}
const looksRealUnquoted = (value) => looksReal(value) && /[A-Za-z]/.test(value) && /\d/.test(value)
  && !/[()[\]{}|\\]/.test(value)
  && !/^(?:[a-z][a-z0-9+.-]*:\/\/|\.{0,2}\/|~\/|[A-Za-z]:)/i.test(value)
  && (looksRandom(value) || !/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/.test(value)); // config.token2 is a reference
const COMMON_LOGIN = /^(?:pass|passwd|password|pwd|pw|secret|user|username|token|root|admin|postgres|guest|x-oauth-basic|\*+|x+|\.+)$/i;
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[?::1\]?|0\.0\.0\.0|host|hostname|(?:.*\.)?example\.(?:com|org|net)|.*\.(?:invalid|test|example|localhost))$/i;
function realUrlLogin([, user, secret, host]) {
  return secret !== user && !COMMON_LOGIN.test(secret)
    && (!LOCAL_HOST.test(host) || (secret.length >= 10 && mixed(secret))) // a simple development password is fine on localhost, a random one is not
    && !isExpression(secret) && !/^[$%{[]/.test(secret) && !SYNTHETIC.test(secret) && (!PLACEHOLDER.test(secret) || looksRandom(secret));
}
const any = (text, pattern, test) => { for (const match of text.matchAll(pattern)) if (test(match)) return true; return false; };

// Files whose unquoted `name: value` lines are data rather than code.
const PLAIN_CONFIG = /\.(?:conf|cfg|ini|cnf|config|properties|ya?ml|toml|tfvars|service|txt|log|md|rst|sh|bash|zsh|fish|ps1|psm1|bat|cmd|env)$/i;
const isConfig = (file) => { const name = baseName(file); return PLAIN_CONFIG.test(name) || /^\.env/i.test(name) || !/.\.[^.]+$/.test(name); };

// Names the kinds of credential found. The value itself is never returned, so it can never be printed.
export function findCredentials(text, { config = false } = {}) {
  const found = [];
  if (PRIVATE_KEY.test(text)) found.push("private key");
  if (any(text, TOKEN_SHAPE, (m) => !isSyntheticToken(m[0])) || SLACK_HOOK.test(text)) found.push("provider token");
  if (any(text, QUOTED, realQuoted) || any(text, XML_VALUE, (m) => looksRealUnquoted(m[1]))
    || any(text, BEARER, realBearer) || (config && any(text, UNQUOTED, (m) => looksRealUnquoted(m[1])))) found.push("inline credential");
  if (any(text, URL_LOGIN, realUrlLogin)) found.push("password in a URL");
  return found;
}

// -------------------------------------------------------------- local paths

const PATH_PATTERNS = [
  /[A-Za-z]:[\\/]+Users[\\/]+([^\\/\s"'`<>]+)/gi,          // a Windows profile, any separator style
  /\/mnt\/[a-z]\/Users\/([^/\s"'`<>]+)/gi,                 // the same profile seen from WSL
  /(?<![\w.~}])\/(?:Users|home)\/([^/\s"'`<>]+)/gi,        // macOS and Linux homes
];
const PLACEHOLDER_USER = /^(?:\.{3}|\u2026|you|your-name|name|user|username|fixture(?:-user)?|private-name|example|[$:{*%[\\].*)[),.;:\]}]*$/i;
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// This machine's own folders: the home folder, the project, and the folder the project sits in
// (usually a workspace naming other projects). Matched literally in each common spelling.
export function machinePathPattern(dir, { home = os.homedir(), tmp = os.tmpdir(), platform = process.platform } = {}) {
  const lib = platform === "win32" ? path.win32 : path.posix;
  const least = platform === "win32" ? 1 : 2; // never a bare drive or a shared top folder such as /opt
  const same = (a, b) => lib.relative(a, b) === "";
  const roots = [];
  const add = (folder, generic = []) => {
    if (!folder || generic.some((other) => same(folder, other))) return;
    const root = lib.parse(folder).root;
    const parts = folder.slice(root.length).split(/[\\/]/).filter(Boolean);
    if (parts.length < least || (parts.length === 1 && /^(?:users|temp|tmp)$/i.test(parts[0]))) return;
    const drive = /^([A-Za-z]):/.exec(root)?.[1];
    const head = drive ? `(?:${drive}:|/mnt/${drive}|/${drive})[\\\\/]+` : "/";
    roots.push(head + parts.map((part) => escapeRe(part).replace(/ /g, "(?: |%20)")).join(drive ? "[\\\\/]+" : "/"));
  };
  add(home);
  add(lib.resolve(dir));
  add(lib.dirname(lib.resolve(dir)), [tmp]);
  return roots.length ? new RegExp(`(?<![\\w.])(?:${roots.join("|")})(?![\\w-])`, platform === "win32" ? "i" : "") : null;
}

export function findPathLeak(text, machine = null) {
  const own = machine?.exec(text);
  if (own) return own[0];
  for (const pattern of PATH_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      // The whole name must be a placeholder: "user" is one, "username2" and "yousef" are people.
      if (!PLACEHOLDER_USER.test(match[1])) return match[0];
    }
  }
  return null;
}

// ------------------------------------------------------------------- bytes

// Text in any encoding, or null for binary data.
export function decodeText(bytes) {
  const utf32 = bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xfe && !bytes[2] && !bytes[3];
  if (!utf32 && bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.toString("utf16le", 2);
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return swapped(bytes.subarray(2));
  const sample = bytes.subarray(0, 8000);
  let even = 0, odd = 0, readable = 0;
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 0) { if (i % 2) odd++; else even++; }
    else if ((sample[i] > 31 && sample[i] < 127) || (sample[i] > 8 && sample[i] < 14)) readable++;
  }
  if (!even && !odd) return bytes.toString("utf8");
  const half = sample.length / 2;
  if (odd > half * 0.6 && even < half * 0.1) return bytes.toString("utf16le"); // UTF-16 with no byte-order mark
  if (even > half * 0.6 && odd < half * 0.1) return swapped(bytes);
  // Readable apart from its NULs: text with a stray NUL, or UTF-32. Anything else is binary.
  if (readable > (sample.length - even - odd) * 0.9) return bytes.filter((byte) => byte !== 0).toString("utf8");
  return null;
}
function swapped(bytes) { return Buffer.from(bytes.subarray(0, bytes.length - (bytes.length % 2))).swap16().toString("utf16le"); }

// One file's contents. Binary data is checked for what is unmistakable there: key blocks, provider
// tokens, random-looking assigned values, and this machine's own folders (image metadata and debug symbols often carry them).
export function inspectBytes(file, bytes, machine = null) {
  const text = decodeText(bytes);
  if (text !== null) return { credentials: findCredentials(text, { config: isConfig(file) }), leak: findPathLeak(text, machine) };
  const raw = bytes.toString("latin1");
  const credentials = [];
  if (PRIVATE_KEY.test(raw)) credentials.push("private key");
  if (any(raw, QUOTED, (m) => looksRandom(m[5]))) credentials.push("inline credential");
  if (any(raw, TOKEN_SHAPE, (m) => !isSyntheticToken(m[0]))) credentials.push("provider token");
  return { credentials, leak: machine?.exec(raw)?.[0] ?? null };
}

export const newFindings = () => ({ secrets: new Set(), paths: new Set(), errors: new Set(), notes: new Set() });
// For text that is not a file: a commit message, a repository description, a generated page.
export function scanText(label, text, into, machine = null) {
  for (const kind of findCredentials(String(text ?? ""), { config: true })) into.secrets.add(`${label} (${kind})`);
  const leak = findPathLeak(String(text ?? ""), machine);
  if (leak) into.paths.add(`${label}: ${leak.slice(0, 60)}`);
  return into;
}
function scanBytes(label, file, bytes, into, machine) {
  const { credentials, leak } = inspectBytes(file, bytes, machine);
  for (const kind of credentials) into.secrets.add(`${label} (${kind})`);
  if (leak) into.paths.add(`${label}: ${leak.slice(0, 60)}`);
  return !credentials.length && !leak; // clean
}

// --------------------------------------------------------------------- git

// Inherited variables could point git at another repository, and replace refs would show the scanner
// something other than the objects a push sends.
export function gitEnv() {
  const env = { ...process.env, GIT_NO_REPLACE_OBJECTS: "1", LC_ALL: "C" };
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_PREFIX", "GIT_COMMON_DIR", "GIT_LITERAL_PATHSPECS"]) delete env[name];
  return env;
}
let calls = 0;
export const gitCalls = () => calls;
function git(dir, args, { input, maxBuffer = 512 * MB } = {}) {
  calls += 1;
  const r = spawnSync("git", ["-c", `safe.directory=${path.resolve(dir).replaceAll("\\", "/")}`, "-C", dir, ...args], { env: gitEnv(), input, maxBuffer, windowsHide: true });
  const ok = r.status === 0 && !r.error;
  return { ok, out: r.stdout ?? Buffer.alloc(0), err: ok ? "" : (r.error?.message || String(r.stderr || "").trim() || `git ${args[0]} failed`).split("\n")[0].slice(0, 160) };
}
const listZ = (buffer) => buffer.toString("utf8").split("\0").filter(Boolean);

// The files `git add -A` would stage, by git's own ignore rules, whether or not this is a repository
// yet. An untracked node_modules is left out, because myrepo is about to ignore it; where .gitignore
// already has that entry, its own rules (which may let some of it back in) decide.
export function publishableFiles(dir) {
  const others = ["ls-files", "-z", "--others", "--exclude-standard"];
  let rules = ""; try { rules = fs.readFileSync(path.join(dir, ".gitignore"), "utf8"); } catch {}
  if (!rules.split(/\r?\n/).some((line) => line.trim() === "node_modules/")) others.push("-x", "node_modules/");
  if (fs.existsSync(path.join(dir, ".git"))) {
    const tracked = git(dir, ["ls-files", "-z", "--cached"]), fresh = git(dir, others);
    if (!tracked.ok || !fresh.ok) return { error: tracked.err || fresh.err };
    return { files: [...new Set([...listZ(tracked.out), ...listZ(fresh.out)])] };
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "myrepo-list-"));
  try {
    const init = git(scratch, ["init", "-q", "--template=", "."]);
    if (!init.ok) return { error: init.err };
    const fresh = git(dir, [`--git-dir=${path.join(scratch, ".git")}`, `--work-tree=${path.resolve(dir)}`, ...others]);
    return fresh.ok ? { files: listZ(fresh.out) } : { error: fresh.err };
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
}

export function scanFiles(dir, files, into, machine = null) {
  for (const file of files) {
    const full = path.join(dir, file);
    let stat;
    try { stat = fs.lstatSync(full); }
    catch (e) { if (e.code !== "ENOENT") into.errors.add(`${file}: ${e.code}`); continue; } // a deleted tracked file is not published
    if (stat.isDirectory()) { into.notes.add(`${file} is a separate git repository; only a pointer to it is published`); continue; }
    if (isSecretFile(file)) into.secrets.add(file);
    if (stat.size > MAX_FILE_BYTES) { into.errors.add(`${file}: over 100 MB, which GitHub rejects`); continue; }
    try { scanBytes(file, file, stat.isSymbolicLink() ? Buffer.from(fs.readlinkSync(full)) : fs.readFileSync(full), into, machine); }
    catch (e) { into.errors.add(`${file}: ${e.code || e.message}`); }
  }
  return into;
}

// Reads each distinct blob once, in batches, rather than starting one process per file per commit.
// `seen` carries cleared blobs from one pass to the next.
function scanBlobs(dir, entries, into, machine, seen) {
  const wanted = new Map();
  for (const { oid, file, label } of entries) {
    if (isSecretFile(file)) into.secrets.add(label);
    const key = `${oid} ${isConfig(file)}`;
    if (seen.has(key)) continue;
    if (!wanted.has(oid)) wanted.set(oid, new Map());
    if (!wanted.get(oid).has(key)) wanted.get(oid).set(key, { file, label });
  }
  if (!wanted.size) return;
  const sizes = git(dir, ["cat-file", "--batch-check"], { input: [...wanted.keys()].join("\n") + "\n" });
  if (!sizes.ok) { into.errors.add(sizes.err); return; }
  const batches = [[]];
  let size = 0;
  for (const line of sizes.out.toString("utf8").split("\n").filter(Boolean)) {
    const [oid, type, bytes] = line.split(" ");
    const label = [...(wanted.get(oid)?.values() ?? [])][0]?.label ?? oid;
    if (type !== "blob") { into.errors.add(`${label}: could not be read`); continue; }
    if (Number(bytes) > MAX_FILE_BYTES) { into.errors.add(`${label}: over 100 MB, which GitHub rejects`); continue; }
    if (size && size + Number(bytes) > BATCH_BYTES) { batches.push([]); size = 0; }
    batches[batches.length - 1].push(oid);
    size += Number(bytes);
  }
  for (const batch of batches.filter((b) => b.length)) {
    const read = git(dir, ["cat-file", "--batch"], { input: batch.join("\n") + "\n", maxBuffer: MAX_FILE_BYTES + BATCH_BYTES + batch.length * 128 });
    if (!read.ok) { into.errors.add(read.err); continue; }
    let at = 0, done = 0;
    while (at < read.out.length) {
      const end = read.out.indexOf(10, at);
      const [oid, type, bytes] = read.out.toString("utf8", at, end).split(" ");
      if (type !== "blob" || !wanted.has(oid)) break;
      const content = read.out.subarray(end + 1, end + 1 + Number(bytes));
      for (const [key, { file, label }] of wanted.get(oid)) {
        if (scanBytes(label, file, content, into, machine)) seen.add(key);
      }
      at = end + 1 + Number(bytes) + 1;
      done += 1;
    }
    if (done !== batch.length) into.errors.add("git returned fewer files than were asked for");
  }
}

// What is staged, which is what the next commit will hold. It can differ from the files on disk.
export function scanIndex(dir, into, machine = null, seen = new Set()) {
  const staged = git(dir, ["ls-files", "-z", "--stage"]);
  if (!staged.ok) { into.errors.add(staged.err); return into; }
  const entries = [];
  for (const row of listZ(staged.out)) {
    const tab = row.indexOf("\t"), [mode, oid] = row.slice(0, tab).split(" "), file = row.slice(tab + 1);
    if (mode !== "160000") entries.push({ oid, file, label: file });
  }
  scanBlobs(dir, entries, into, machine, seen);
  return into;
}

// Every version of every file the given commits introduce, including files deleted since, plus the
// commit messages. `authors` collects the e-mail addresses that become public with them.
export function scanHistory(dir, revisions, into, machine = null, seen = new Set()) {
  const log = (...args) => git(dir, ["-c", "log.showRoot=true", "-c", "log.diffMerges=separate", "-c", "log.showSignature=false", "log", "--no-color", "-z", ...args, ...revisions, "--"]);
  const changes = log("-m", "--raw", "--no-abbrev", "--no-renames", "--format=");
  const messages = log("--no-patch", "--format=%H%n%ae%n%ce%n%B");
  const authors = new Set();
  let commits = 0;
  if (!changes.ok || !messages.ok) { into.errors.add(changes.err || messages.err); return { commits, authors }; }
  const entries = [], rows = changes.out.toString("utf8").split("\0");
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i].replace(/^\n+/, "");
    if (!row) continue;
    const match = /^:\d+ (\d+) [0-9a-f]+ ([0-9a-f]+) ([A-Z])\d*$/.exec(row);
    if (!match) { into.errors.add("git history was not in the expected format"); break; }
    const file = rows[++i];
    if (match[3] !== "D" && match[1] !== "160000") entries.push({ oid: match[2], file, label: `history: ${file}` });
  }
  scanBlobs(dir, entries, into, machine, seen);
  for (const record of messages.out.toString("utf8").split("\0")) {
    const [commit, author, committer, ...body] = record.replace(/^\n+/, "").split("\n");
    if (!commit) continue;
    commits += 1;
    for (const email of [author, committer]) if (email) authors.add(email);
    scanText(`commit message ${commit.slice(0, 12)}`, body.join("\n"), into, machine);
  }
  return { commits, authors };
}
