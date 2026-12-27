// Shared by the signed-release smoke gate and the local candidate qualification.
// Only synthetic files are created in the temporary checkout.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { evidenceDir } from "../momm/scripts/evidence-location.mjs";
import { createPrivateDirectory, requirePrivateEvidence } from "../momm/scripts/evidence-permissions.mjs";
import { git, run, stateDir, treeHash, verifySignature, update, readLock } from "../momm/scripts/update.mjs";

const PRIOR = Object.freeze({
  "1.18.1": "99b5819e4bae01542ecaa53bdaf7d6eb0e3d6885",
  "1.18.2": "05fbd39bda58f2bc8a120e4afd55121aac71d25c",
});

function snapshot(file) {
  const stat = fs.lstatSync(file, { bigint: true });
  assert(stat.isFile() || stat.isDirectory(), "Evidence must remain a regular file or directory");
  const readWindowsPermissions = stat.isDirectory()
    ? "[IO.Directory]::GetAccessControl($env:MOMM_LIFECYCLE_ACL_TARGET)"
    : "[IO.File]::GetAccessControl($env:MOMM_LIFECYCLE_ACL_TARGET)";
  const sddl = process.platform === "win32" ? run(
    path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'; (${readWindowsPermissions}).GetSecurityDescriptorSddlForm('Owner,Group,Access')`],
    path.dirname(file), { env: { ...process.env, MOMM_LIFECYCLE_ACL_TARGET: file } },
  ).trim() : null;
  return {
    bytes: stat.isFile() ? fs.readFileSync(file) : null,
    entries: stat.isDirectory() ? fs.readdirSync(file).sort() : null,
    mode: stat.mode, uid: stat.uid, gid: stat.gid, dev: stat.dev, ino: stat.ino, sddl,
  };
}

export function installFixtureLinks(installed, harness, version) {
  assert(/^\d+\.\d+\.\d+$/.test(version), "Fixture installer requires a release version");
  const [major, minor, patch] = version.split(".").map(Number);
  const args = ["install.mjs", "--custom-dir", harness, "--skills", "momm"];
  // Reviewer CLI installation was introduced in 1.18.2.
  if (major > 1 || (major === 1 && (minor > 18 || (minor === 18 && patch >= 2)))) args.push("--links-only");
  run(process.execPath, args, installed);
}

let usingFixtureProfile = false;
export async function withFixtureProfile(fixture, label, exercise) {
  assert(!usingFixtureProfile, "Run ledger lifecycle fixtures sequentially");
  const profile = path.join(fixture, `profile-${label}`);
  fs.mkdirSync(profile);
  const env = {
    HOME: profile, USERPROFILE: profile, APPDATA: profile, LOCALAPPDATA: profile, XDG_CONFIG_HOME: profile,
    NO_UPDATE_CHECK: "1", MOMM_EVIDENCE_HOME: path.join(fixture, `outside-evidence-${label}`),
  };
  const original = new Map(Object.keys(env).map(key => [key, process.env[key]]));
  usingFixtureProfile = true;
  try {
    Object.assign(process.env, env);
    return await exercise();
  } finally {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    usingFixtureProfile = false;
  }
}

export async function checkLedgerLifecycle({ source, fixture, from, manifest, candidate, verifyCandidate }) {
  const oldCommit = PRIOR[from];
  assert(oldCommit, "Unknown prior stable release for lifecycle fixture");
  const oldTag = `momm-${from}`;
  assert.equal(git(source, "rev-parse", `${oldTag}^{commit}`), oldCommit);
  verifySignature(source, oldTag, "stable");
  const oldManifest = JSON.parse(git(source, "show", `${oldCommit}:versions.json`));
  const oldEntry = oldManifest.momm_releases.find(row => row.tag === oldTag);
  assert.equal(oldEntry?.hash_covers, "git-tree-blobs-excluding-versions/1");
  assert.equal(treeHash(source, oldCommit), oldEntry.sha256);
  return withFixtureProfile(fixture, from,
    () => exerciseLedgerLifecycle({ source, fixture, from, manifest, candidate, verifyCandidate, oldCommit }));
}

async function exerciseLedgerLifecycle({ source, fixture, from, manifest, candidate, verifyCandidate, oldCommit }) {
  const installed = path.join(fixture, `installed-${from}`);
  const harness = path.join(fixture, `harness-${from}`);
  git(fixture, "clone", "--no-checkout", "--no-hardlinks", source, installed);
  git(installed, "-c", "core.hooksPath=", "checkout", "--detach", oldCommit);
  installFixtureLinks(installed, harness, from);
  const receipt = readLock(installed);
  assert.equal(receipt.current.version, from);

  const ledger = path.join(installed, ".ensemble_reviews");
  const outside = evidenceDir({ cwd: installed });
  const externalHome = process.env.MOMM_EVIDENCE_HOME;
  assert.equal(path.dirname(outside), externalHome, "The test expects a per-project directory under the fixture evidence home");
  const entries = [ledger, externalHome, outside];
  for (const directory of entries) {
    if (process.platform === "win32") assert(createPrivateDirectory(directory), "Could not create a private Windows fixture");
    else fs.mkdirSync(directory, { mode: 0o700 });
    requirePrivateEvidence(directory);
  }
  for (const directory of [ledger, outside]) {
    const file = path.join(directory, "review-log.jsonl");
    fs.writeFileSync(file, '{"synthetic":true}\n', { flag: "wx", mode: 0o600 });
    entries.push(file);
  }
  const preserved = entries.map(snapshot);
  const assertPreserved = () => assert.deepEqual(entries.map(snapshot), preserved);
  const assertLinks = () => assert.equal(fs.realpathSync(path.join(harness, "momm")), fs.realpathSync(path.join(installed, "momm")));
  const legacy = await import(pathToFileURL(path.join(installed, "momm/scripts/update.mjs")).href);
  const active = from === "1.18.2" ? legacy : { update, verifySignature };
  const tag = `momm-${manifest.momm}`;
  let verifications = 0;
  const settings = verifier => ({
    remote: source, manifest: async () => manifest, log: () => {}, inventory: assertLinks,
    verifySignature(repo, ref, channel) {
      assert.equal(channel, "stable");
      assert([tag, `refs/tags/${tag}`].includes(ref));
      assert.equal(git(repo, "rev-parse", `${ref}^{commit}`), candidate);
      const result = (verifyCandidate ?? verifier)(repo, ref, channel);
      verifications++;
      return result;
    },
  });
  const options = settings(active.verifySignature);
  const args = ["--repo", installed, "--version", manifest.momm];

  // A verified copy of the newer updater bridges 1.18.1. 1.18.2 uses its installed updater
  // because the release does not change ignore rules relative to that baseline.
  await active.update([...args, "--dry-run"], options);
  assert.equal(git(installed, "rev-parse", "HEAD"), oldCommit);
  assert.deepEqual(readLock(installed), receipt);
  assertPreserved();
  if (from === "1.18.1") {
    await assert.rejects(legacy.update([...args, "--apply", "--yes", "--accept-protocol"], settings(legacy.verifySignature)), /Ignore rules change/);
    assert.equal(git(installed, "rev-parse", "HEAD"), oldCommit);
    assert.deepEqual(readLock(installed), receipt);
    assertPreserved();
  }
  await active.update([...args, "--apply", "--yes", "--accept-protocol"], options);
  assert.equal(verifications, from === "1.18.1" ? 3 : 2, "The active updater must verify each candidate staging");
  assert.equal(git(installed, "rev-parse", "HEAD"), candidate);
  const upgraded = readLock(installed);
  assert.equal(upgraded.current.version, manifest.momm);
  assert.deepEqual(upgraded.installations, receipt.installations);
  assertLinks();
  assertPreserved();
  // Exercise the actual retained runner rather than the currently imported updater.
  const retainedUpdater = path.join(stateDir(installed), "update.mjs");
  git(installed, "remote", "set-url", "origin", path.join(fixture, "unreachable-origin"));
  const rollback = run(process.execPath, [retainedUpdater, "--repo", installed, "--rollback", "--yes"], installed, { timeout: 600_000 });
  assert.match(rollback, /Offline rollback/);
  assert.match(rollback, /Rollback verified/);
  assert.equal(git(installed, "rev-parse", "HEAD"), oldCommit);
  const restored = readLock(installed);
  assert.equal(restored.current.version, from);
  assert.deepEqual(restored.installations, receipt.installations);
  assertLinks();
  assertPreserved();
  return { from, candidate, apply: true, offline_rollback: true, files_and_permissions_preserved: true, signed_candidate_verified: !verifyCandidate };
}

async function qualifyCandidate(from) {
  assert(PRIOR[from], "Usage: node scripts/momm-ledger-lifecycle.mjs 1.18.1|1.18.2");
  const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  assert.equal(git(checkout, "status", "--porcelain"), "", "Qualification needs an exact clean candidate");
  const candidate = git(checkout, "rev-parse", "HEAD");
  const manifest = JSON.parse(git(checkout, "show", "HEAD:versions.json"));
  assert.equal(manifest.momm, "1.18.3");
  const tag = "momm-1.18.3";
  const entry = manifest.momm_releases.find(release => release.tag === tag);
  assert.equal(entry?.hash_covers, "git-tree-blobs-excluding-versions/1");
  assert.equal(treeHash(checkout, candidate), entry.sha256);

  const tempRoot = fs.realpathSync(os.tmpdir());
  const fixture = fs.mkdtempSync(path.join(tempRoot, "momm-candidate-lifecycle-"));
  try {
    const source = path.join(fixture, "local-release");
    git(fixture, "clone", "--no-checkout", "--no-hardlinks", checkout, source);
    // Only the candidate fixture tag is unsigned. The predecessor uses the real
    // release signature, and the publication workflow verifies both signatures.
    git(source, "-c", "tag.gpgsign=false", "-c", "user.name=MOMM Test", "-c", "user.email=momm@example.invalid",
      "tag", "-a", tag, candidate, "-m", "Synthetic tag for the isolated lifecycle test");
    const tagObject = git(source, "rev-parse", `refs/tags/${tag}`);
    const verifyCandidate = (repo, ref, channel) => {
      assert.equal(channel, "stable");
      assert.equal(git(repo, "rev-parse", ref), tagObject);
      assert.equal(git(repo, "rev-parse", `${ref}^{commit}`), candidate);
    };
    console.log(JSON.stringify(await checkLedgerLifecycle({ source, fixture, from, manifest, candidate, verifyCandidate })));
  } finally {
    if (fs.existsSync(fixture) && fs.realpathSync(fixture) === fixture && path.dirname(fixture) === tempRoot && path.basename(fixture).startsWith("momm-candidate-lifecycle-")) {
      fs.rmSync(fixture, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
}

function isEntrypoint() {
  try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
}

if (isEntrypoint()) {
  assert.equal(process.argv.length, 3, "Usage: node scripts/momm-ledger-lifecycle.mjs 1.18.1|1.18.2");
  await qualifyCandidate(process.argv[2]);
}
