#!/usr/bin/env node
// Real temporary Git repositories; only the trust service is stubbed for
// successful transaction tests. Production unsigned rejection is also tested.
import {reviewerInstallerFiles} from '../development-tests/installer-fixture-files.mjs';
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import * as updater from "./update.mjs";
import { update, parse, git, run, resolveTool, treeHash, readLock, recordInstall, stateDir, dailyCheck, updateCheckDisabled, hash, verifySignature, signingEnv, provenance, newer, captureExec, cliBinary, lastSuccessfulReviews, checkAll, checkAllTable } from "./update.mjs";
delete process.env.MOMM_EVIDENCE_HOME; // test isolation: this suite decides where its fixtures' evidence lives

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// The synthetic home is installed BEFORE the imported suites run. Neither of them reads HOME today,
// so nothing was written to the real profile, but that was a property of those suites rather than
// anything enforced here; an added home-reading assertion would have inherited the real profile.
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "momm-update-tests-"));
const HOME_KEYS = ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME"];
const originalHome = Object.fromEntries(HOME_KEYS.map(k => [k, process.env[k]]));
const syntheticHome = path.join(fixture, 'synthetic-home');
for (const key of HOME_KEYS) process.env[key] = syntheticHome;
fs.mkdirSync(syntheticHome);
await import('./update-safety.test.mjs');
await import('./update-receipt.test.mjs');
const remote = path.join(fixture, "remote"), installed = path.join(fixture, "installed");
const results = {};
let failures = 0;
// Record every failure rather than aborting at the first, so one run shows the whole picture; the exit code still fails.
async function test(name, fn) { try { await fn(); results[name] = true; } catch (e) { failures++; results[name] = `FAILED: ${e.message.split("\n")[0].slice(0, 300)}`; } }
function write(root, file, text) { const p = path.join(root, file); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
function commit(root, message) { git(root, "add", "."); git(root, "-c", "user.name=MOMM test", "-c", "user.email=momm-test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-m", message); return git(root, "rev-parse", "HEAD"); }
// An annotated tag that is never signed. `git tag -a` signs when this machine's Git configuration has
// tag.gpgSign on, and a fixture must not start anyone's signing program (gate review of 1.17.3).
const unsignedTag = (root, name) => git(root, "-c", "user.name=MOMM test", "-c", "user.email=momm-test@example.invalid", "-c", "tag.gpgSign=false", "tag", "-a", name, "-m", "unsigned fixture");
const log = () => {};
try {
  fs.mkdirSync(remote);
  await test("aliased_cli_entry_runs_instead_of_silent_success", () => {
    const alias = path.join(fixture, "scripts-alias");
    fs.symlinkSync(path.join(source, "momm/scripts"), alias, process.platform === "win32" ? "junction" : "dir");
    try {
      const canonical = run(process.execPath, [path.join(source, "momm/scripts/update.mjs"), "--help"], fixture);
      const aliased = run(process.execPath, [path.join(alias, "update.mjs"), "--help"], fixture);
      assert(canonical.trim().length > 0);
      assert.equal(aliased, canonical, "The same real entrypoint must execute through a directory alias");
    } finally { fs.unlinkSync(alias); }
  });
  git(remote, "init");
  for (const file of [...reviewerInstallerFiles, "momm/scripts/install.mjs", "momm/scripts/installations.mjs", "momm/scripts/update.mjs", "momm/scripts/bootstrap.mjs", "install.mjs"]) write(remote, file, fs.readFileSync(path.join(source, file)));
  // Headings as well as text, so the consent-gate summary (S8) has sections to compare.
  write(remote, "momm/SKILL.md", "# Fixture skill\n\nOriginal protocol\n\n## Kept section\n\nsame text\n\n## Retired section\n\nold text\n");
  write(remote, "sibling/SKILL.md", "A separately installed sibling\n");
  write(remote, "momm/scripts/multi-review.mjs", "const MOMM_VERSION = '1.0.0'; console.log('fixture dispatcher one');\n");
  write(remote, "versions.json", JSON.stringify({ momm: "1.0.0" }));
  write(remote, ".gitignore", "user-cache/\n");
  const first = commit(remote, "fixture one");
  git(fixture, "clone", remote, installed);
  const custom = path.join(fixture, "harness");
  run(process.execPath, ["momm/scripts/install.mjs", "--links-only", "--custom-dir", custom], installed);
  await test("explicit_install_records_exact_custom_harness", () => {
    assert.deepEqual(readLock(installed).custom_dirs, [custom]);
    assert.deepEqual(readLock(installed).targets, []);
    assert.equal(fs.realpathSync(path.join(custom, "momm")), fs.realpathSync(path.join(installed, "momm")));
  });
  const secondHarness = path.join(fixture, "second-harness");
  run(process.execPath, ["install.mjs", "--skills", "momm,sibling", "--links-only", "--custom-dir", secondHarness], installed);
  write(remote, 'intermediate.txt', 'first intervening change\n'); commit(remote, 'intermediate one');
  write(remote, 'intermediate.txt', 'second intervening change\n'); commit(remote, 'intermediate two');
  write(remote, "momm/SKILL.md", "# Fixture skill\n\nExplicit new protocol\n\n## Kept section\n\nsame text\n\n## Added section\n\nnew text\n");
  write(remote, "momm/scripts/multi-review.mjs", "const MOMM_VERSION = '1.1.0'; console.log('fixture dispatcher two');\n");
  write(remote, "versions.json", JSON.stringify({ momm: "1.1.0" }));
  write(remote, ".gitignore", "# New release has different ignore rules\nnew-cache/\n");
  const second = commit(remote, "fixture two");
  unsignedTag(remote, "momm-1.1.0");
  const release = { version: "1.1.0", tag: "momm-1.1.0", sha256: treeHash(remote, "HEAD"), hash_covers: "git-tree-blobs-excluding-versions/1", changes: ["Explicit protocol change"] };
  const manifest = async () => ({ momm: "1.1.0", momm_releases: [release] });
  let verified = 0;
  const deps = { remote, manifest, log, verifySignature: (root, ref, channel) => { assert.equal(ref, "momm-1.1.0"); assert.equal(channel, "stable"); verified++; } };
  const command = args => update(["--repo", installed, ...args], deps);
  const lockPath = path.join(stateDir(installed), "momm.lock");
  await test("manifest_check_does_not_fetch_or_mutate_receipt", async () => {
    const before = fs.readFileSync(lockPath, "utf8"), refs = git(installed, "show-ref");
    await command([]);
    assert.equal(fs.readFileSync(lockPath, "utf8"), before); assert.equal(git(installed, "show-ref"), refs); assert.equal(verified, 0);
  });
  await test("signed_preview_uses_discoverable_nonbare_staging_without_checkout", async () => {
    let inspected = false;
    await update(["--repo", installed, "--dry-run"], { ...deps, verifySignature: (root, ref, channel) => {
      assert.equal(git(root, "rev-parse", "--is-bare-repository"), "false", "gitsign requires discoverable non-bare staging");
      assert(fs.statSync(path.join(root, ".git")).isDirectory());
      assert.deepEqual(fs.readdirSync(root), [".git"], "candidate files must not be checked out before verification");
      deps.verifySignature(root, ref, channel);
      inspected = true;
    } });
    assert(inspected, "preview must reach its signature verifier");
  });
  await test("dry_run_shows_policy_without_installed_ref_or_lock_changes", async () => {
    const before = fs.readFileSync(lockPath, "utf8"), refs = git(installed, "show-ref"), logs = [];
    await update(["--repo", installed, "--dry-run"], { ...deps, log: s => logs.push(s) });
    assert(logs.some(s => s.includes("Explicit new protocol"))); assert(logs.some(s => s.includes("Network:")));
    assert.equal(fs.readFileSync(lockPath, "utf8"), before); assert.equal(git(installed, "show-ref"), refs); assert.equal(git(installed, "rev-parse", "HEAD"), first);
  });
  await test("unsigned_tag_fails_production_verifier", async () => {
    await assert.rejects(update(["--repo", installed, "--apply", "--yes", "--accept-protocol"], { ...deps, verifySignature }), error => ['signature_unverified', 'gitsign_missing'].includes(error.code));
    assert.equal(git(installed, "rev-parse", "HEAD"), first);
  });
  await test("yes_does_not_accept_changed_protocol", async () => {
    await assert.rejects(command(["--apply", "--yes"]), /--accept-protocol/); assert.equal(git(installed, "rev-parse", "HEAD"), first);
  });
  // S8 (1.17.1): the gate showed only the full diff. A short list now comes first: the protocol files that
  // changed and the SKILL.md headings added, removed or changed. The gate itself is the one tested above.
  await test("protocol_gate_prints_a_summary_before_the_full_diff", async () => {
    for (const mode of [["--apply", "--yes"], ["--dry-run"]]) {
      const logs = []; let error;
      try { await update(["--repo", installed, ...mode], { ...deps, log: s => logs.push(s) }); } catch (e) { error = e; }
      if (mode[0] === "--apply") assert.match(error?.message ?? "", /Policy changed[^]*--accept-protocol[^]*--yes never bypasses/, "the gate is unchanged");
      else assert.equal(error, undefined);
      const summaryAt = logs.findIndex(s => s.startsWith("Protocol change summary")), diffAt = logs.findIndex(s => s.startsWith("Protocol / default-rules / persona diff"));
      assert(summaryAt >= 0, `${mode[0]}: no protocol change summary was printed`);
      assert(diffAt > summaryAt, "the summary comes first, then the full diff");
      const summary = logs[summaryAt];
      assert.match(summary, /changed +momm\/SKILL\.md/); assert.match(summary, /changed +momm\/scripts\/multi-review\.mjs/);
      assert(!summary.includes("intermediate.txt") && !summary.includes("versions.json"), "only protocol files are listed");
      assert.match(summary, /added +## Added section/); assert.match(summary, /removed +## Retired section/); assert.match(summary, /changed +# Fixture skill/);
      assert(!summary.includes("## Kept section"), "a section whose text is the same is not listed");
      assert(summary.length < 2000, "a short list, not a second diff");
      assert(logs[diffAt].includes("+Explicit new protocol") && logs[diffAt].includes("-Original protocol"), "the full diff follows as before");
      assert.equal(git(installed, "rev-parse", "HEAD"), first);
    }
  });
  await test("skill_heading_summary_compares_sections_and_ignores_fenced_code", () => {
    assert.equal(typeof updater.headingChanges, "function", "update.mjs must export headingChanges");
    const before = ["---", "name: momm", "---", "# Title", "intro", "## Run", "step one", "```sh", "# not a heading", "```", "## Gone", "x", "## Same", "kept"].join("\r\n");
    const after = ["---", "name: momm", "---", "# Title", "intro", "## Run", "step one, changed", "```sh", "# still not a heading", "```", "## New", "y", "## Same", "kept"].join("\n");
    assert.deepEqual(updater.headingChanges(before, after), { added: ["## New"], removed: ["## Gone"], changed: ["## Run"] });
    assert.deepEqual(updater.headingChanges("# T\nx\n", "# T\r\nx\r\n"), { added: [], removed: [], changed: [] }, "line endings alone are not a change");
    assert.deepEqual(updater.headingChanges("---\ndescription: a\n---\n# T\n", "---\ndescription: b\n---\n# T\n"), { added: [], removed: [], changed: ["(text before the first heading)"] });
    assert.deepEqual(updater.headingChanges("", "# T\nx\n## U\n"), { added: ["# T", "## U"], removed: [], changed: [] }, "a new file lists its headings as added");
    assert.deepEqual(updater.headingChanges("## A\none\n## A\ntwo\n", "## A\none\n## A\nthree\n"), { added: [], removed: [], changed: ["## A"] }, "a repeated heading is compared as a whole");
    assert.deepEqual(updater.headingChanges("#hashtag\n####### seven\n", "#hashtag changed\n####### seven\n").changed, ["(text before the first heading)"], "not headings: no space after the marks, or more than six");
  });
  // Gate review of 1.17.1 (fence-closer-with-info, invalid-fence-closer): any later fence-shaped line closed an
  // open fence, so ```js inside a block ended it; sample lines then read as headings and the real headings
  // after them were swallowed. Markdown's rule: a closing fence is the same mark, at least as long, followed
  // only by spaces or tabs; and a backtick line with a backtick after the mark opens nothing.
  await test("skill_heading_summary_follows_markdown_fence_rules", () => {
    const none = { added: [], removed: [] };
    const withInfo = body => ["## Rules", "```", "```js", "## Not a heading", "still code", "```", "## Real", body].join("\n");
    assert.deepEqual(updater.headingChanges(withInfo("one"), withInfo("two")), { ...none, changed: ["## Real"] }, "```js inside an open block does not close it");
    const trailing = sample => ["# A", "~~~~", "~~~~ not a close", `# ${sample}`, "~~~", "``` nor this", "~~~~  \t", "# B", "text"].join("\n");
    assert.deepEqual(updater.headingChanges(trailing("sample"), trailing("revised")), { ...none, changed: ["# A"] }, "text after the mark, a shorter mark and the other mark do not close; spaces and tabs after the mark do");
    const span = body => ["```not a fence``` here", "# H1", "a", "# H2", body].join("\n");
    assert.deepEqual(updater.headingChanges(span("b"), span("c")), { ...none, changed: ["# H2"] }, "a backtick line with a backtick after the mark is not a fence");
    const tilde = body => ["~~~js extra `words`", "# code", "~~~js", "# still code", "~~~", "# H", body].join("\n");
    assert.deepEqual(updater.headingChanges(tilde("x"), tilde("y")), { ...none, changed: ["# H"] }, "a tilde fence may carry any text when it opens, none when it closes");
    // A fence that is never closed runs to the end, as in Markdown. Its text is still compared: a change inside
    // it shows as a change of the section it sits in.
    assert.deepEqual(updater.headingChanges("# A\n```\n# x\n", "# A\n```\n# y\n"), { ...none, changed: ["# A"] });
  });
  // Gate review of 1.17.1 (duplicate-heading-merge-masks-moves): the summary must never read as "nothing
  // changed" when sections moved. Sections that changed places compared equal one by one, and the bodies of
  // a repeated heading were joined with a NUL, so text containing one could make two layouts compare equal.
  await test("skill_heading_summary_reports_moved_sections_and_keeps_repeated_headings_apart", () => {
    const none = { added: [], removed: [] }, NUL = String.fromCharCode(0), ORDER = "(order of sections)", h = updater.headingChanges;
    assert.deepEqual(h("## A\nx\n## B\ny", "## B\ny\n## A\nx"), { ...none, changed: [ORDER] }, "two sections changed places");
    assert.deepEqual(h("## Notes\nfoo\n## Other\nx\n## Notes\nbar", "## Notes\nfoo\n## Notes\nbar\n## Other\nx"), { ...none, changed: [ORDER] }, "a section moved past a repeated heading");
    assert.deepEqual(h("## A\nfoo\n## A\nbar", "## A\nbar\n## A\nfoo"), { ...none, changed: ["## A"] }, "text exchanged between two sections of one name");
    assert.deepEqual(h(`## N\nx${NUL}y\n## N\nz`, `## N\nx\n## N\ny${NUL}z`), { ...none, changed: ["## N"] }, "each occurrence is compared with the same occurrence");
    assert.deepEqual(h(`## A\nx${NUL}y`, "## A\nx\n## A\ny"), { ...none, changed: ["## A"] }, "one section is never equal to two");
    // Not a change of order: a repeat that was dropped (the heading itself is listed), or sections added and removed.
    assert.deepEqual(h("## A\nx\n## A\ny\n## B\nz", "## A\nx\n## B\nz"), { ...none, changed: ["## A"] });
    assert.deepEqual(h("## A\nx\n## B\ny", "## A\nx\n## C\nz\n## B\ny"), { added: ["## C"], removed: [], changed: [] });
    assert.deepEqual(h("## A\nx\n## B\ny", "## C\nz\n## B\nw\n## A\nx"), { added: ["## C"], removed: [], changed: ["## B", ORDER] }, "order is reported beside the other changes");
    assert.deepEqual(h("## A\nx\n## B\ny", "## A\r\nx\r\n## B\r\ny"), { ...none, changed: [] }, "line endings alone are still not a change");
  });
  // Gate review of 1.17.1: a label cut to fit the summary says so, and sections that only changed places are
  // listed at the gate instead of "none added, removed or changed".
  await test("protocol_summary_marks_a_cut_label_and_lists_reordered_sections", () => {
    const repo = path.join(fixture, "summary-labels"), long = `## ${"a long heading ".repeat(12).trim()}`;
    fs.mkdirSync(repo); git(repo, "init");
    write(repo, "momm/SKILL.md", "# T\n\ntext\n"); const one = commit(repo, "one");
    write(repo, "momm/SKILL.md", `# T\n\ntext\n\n${long}\n\nbody\n\n## Short\n\nbody\n`); const two = commit(repo, "two");
    write(repo, "momm/SKILL.md", `# T\n\ntext\n\n## Short\n\nbody\n\n${long}\n\nbody\n`); const three = commit(repo, "three");
    const added = updater.policySummary(repo, one, two).split("\n"), cut = added.find(row => row.includes("## a long heading"));
    assert(long.length > 120 && cut, "the fixture heading is longer than a label");
    assert.match(cut, /^ {4}added {4}## a long heading.*\.\.\.$/, "a cut label ends with a mark");
    assert.equal(cut.slice("    added    ".length).length, 120, "and still fits the bound");
    assert(added.includes("    added    ## Short"), "a label that fits is printed whole, with no mark");
    const moved = updater.policySummary(repo, two, three);
    assert.match(moved, /^ {4}changed {2}\(order of sections\)$/m); assert(!moved.includes("none added, removed or changed"), "a reordered file is never summarised as unchanged");
    assert(updater.policySummary(repo, two, two.slice(0, 12)).includes("momm/SKILL.md: not changed."), "an unchanged file still says so");
  });
  // Gate review of 1.17.1: momm/SKILL.md is read only on a side where the diff says it exists. A failed read
  // used to count as an empty file, so a file that could not be read on either side was summarised as "none
  // added, removed or changed". Here it is a Git link to a commit that is not there: listed, never readable.
  await test("protocol_summary_stops_when_the_skill_file_cannot_be_read_and_reads_no_absent_side", () => {
    const identity = ["-c", "user.name=MOMM test", "-c", "user.email=momm-test@example.invalid", "-c", "commit.gpgsign=false"];
    const repo = path.join(fixture, "summary-unreadable"); fs.mkdirSync(repo); git(repo, "init");
    write(repo, "a.txt", "a\n"); const base = commit(repo, "base");
    const link = digit => { git(repo, "update-index", "--add", "--cacheinfo", `160000,${digit.repeat(base.length)},momm/SKILL.md`); git(repo, ...identity, "commit", "-m", `link ${digit}`); return git(repo, "rev-parse", "HEAD"); };
    const one = link("1"), two = link("2");
    for (const [from, to, what] of [[one, two, "both sides"], [base, one, "the new side"], [one, base, "the old side"]]) {
      let summary = null, error;
      try { summary = updater.policySummary(repo, from, to); } catch (e) { error = e; }
      assert.equal(summary, null, `unreadable on ${what}: no summary may be printed, least of all "none added, removed or changed"`);
      assert.equal(error?.code, "command_failed", `unreadable on ${what}: the command stops on Git's own error`);
    }
    const plain = path.join(fixture, "summary-absent"); fs.mkdirSync(plain); git(plain, "init");
    write(plain, "a.txt", "a\n"); const without = commit(plain, "without");
    write(plain, "momm/SKILL.md", "# T\n\ntext\n\n## U\n\nmore\n"); const withFile = commit(plain, "with");
    const rows = (from, to) => updater.policySummary(plain, from, to).split("\n").slice(2).map(row => row.trim().replace(/ +/g, " "));
    assert.deepEqual(rows(without, withFile), ["added momm/SKILL.md", "momm/SKILL.md headings (changed: the text under the heading differs):", "added # T", "added ## U"], "a new file: every heading added");
    assert.deepEqual(rows(withFile, without), ["removed momm/SKILL.md", "momm/SKILL.md headings (changed: the text under the heading differs):", "removed # T", "removed ## U"], "a deleted file: every heading removed");
  });
  // R8 (1.17.1; field report of 3 October 2026): installing 1.17.0 failed at the checkout on a leftover
  // .git/index.lock (empty, six days old, no Git process running), after the transaction had been staged.
  // A Git lock is now reported before anything starts. It is never removed, and its age is shown, not judged.
  const DAY = 864e5, gitDirOf = repo => path.resolve(repo, git(repo, "rev-parse", "--git-dir"));
  // A minute beyond the round figure, so a file system that rounds a timestamp cannot show one unit less.
  const plantLock = (name, age = 6 * DAY + 60_000) => { const file = path.join(gitDirOf(installed), name), at = new Date(Date.now() - age); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, ""); fs.utimesSync(file, at, at); return file; };
  // The updater prints real paths; a temp folder can be spelled differently (8.3 short names on hosted Windows).
  const sameFile = (a, b) => fs.realpathSync.native(a) === fs.realpathSync.native(b);
  const refused = async (args, extra = {}) => { const logs = []; let error; try { await update(["--repo", installed, ...args], { ...deps, log: s => logs.push(s), ...extra }); } catch (e) { error = e; } return { error, logs }; };
  await test("git_lock_stops_dry_run_and_apply_before_any_change", async () => {
    const lockFile = plantLock("index.lock"), stamp = fs.statSync(lockFile).mtimeMs;
    const receipt = fs.readFileSync(lockPath, "utf8"), refs = git(installed, "show-ref"), checks = verified;
    try {
      for (const mode of [["--dry-run"], ["--apply", "--yes", "--accept-protocol"]]) {
        const { error, logs } = await refused(mode);
        assert(error, `${mode[0]} must stop on a Git lock`); assert.equal(error.code, "git_lock_present", error.message.split("\n")[0]);
        assert.equal(error.locks.length, 1); assert(sameFile(error.locks[0].file, lockFile), error.locks[0].file);
        assert(error.message.includes(error.locks[0].file), "the message names the lock by its full path");
        assert.match(error.message, /6 days/, "the age is shown"); assert.match(error.message, /does not prove/i, "age is never proof that a lock is stale");
        assert.match(error.message, process.platform === "win32" ? /tasklist/ : /pgrep/, "how to check that no Git process is running");
        assert.match(error.message, /remove that one file yourself/i); assert.match(error.message, /never removes a Git lock/i);
        assert.match(error.message, /nothing was changed/i); assert(error.message.split("\n").length <= 12, "one plain message");
        assert.deepEqual(logs, [], "stopped before the first request: nothing fetched, staged or printed");
        assert.equal(verified, checks, "no release was staged or verified");
        assert.equal(fs.readFileSync(lockPath, "utf8"), receipt); assert.equal(git(installed, "show-ref"), refs); assert.equal(git(installed, "rev-parse", "HEAD"), first);
        for (const name of ["transaction.json", "update.active"]) assert.equal(fs.existsSync(path.join(stateDir(installed), name)), false, `${name} was left behind`);
        assert.equal(fs.statSync(lockFile).size, 0); assert.equal(fs.statSync(lockFile).mtimeMs, stamp, "the lock is left exactly as it was found");
      }
      // The commands that change no checkout are not held up: the release information check and the channel setting.
      await command([]); await command(["--channel", "stable"]);
      assert(fs.existsSync(lockFile));
    } finally { fs.unlinkSync(lockFile); }
  });
  await test("git_lock_age_never_decides_and_every_standard_lock_is_reported", async () => {
    // A lock two seconds old and one more than a year old are refused alike, and both are still there afterwards.
    for (const [age, shown] of [[2_000, /\b\d{1,2} seconds? ago/], [400 * DAY, /\b(399|400) days ago/]]) {
      const lockFile = plantLock("index.lock", age);
      try { const { error } = await refused(["--dry-run"]); assert.equal(error?.code, "git_lock_present"); assert.match(error.message, shown); assert.match(error.message, /does not prove/i); assert(fs.existsSync(lockFile), "a lock is never removed, whatever its age"); }
      finally { fs.unlinkSync(lockFile); }
    }
    for (const name of ["HEAD.lock", "config.lock", "shallow.lock", "packed-refs.lock", "refs/heads/fixture.lock", "refs/momm/verified.lock"]) {
      const lockFile = plantLock(name);
      try {
        const { error, logs } = await refused(["--apply", "--yes", "--accept-protocol"]);
        assert.equal(error?.code, "git_lock_present", `${name}: ${error?.message.split("\n")[0]}`); assert(sameFile(error.locks[0].file, lockFile)); assert.deepEqual(logs, []);
        assert(fs.existsSync(lockFile), `${name} was removed`); assert.equal(git(installed, "rev-parse", "HEAD"), first);
      } finally { fs.unlinkSync(lockFile); }
    }
    try { fs.rmdirSync(path.join(gitDirOf(installed), "refs", "momm")); } catch { /* not empty or absent: leave it */ }
    const both = [plantLock("index.lock"), plantLock("refs/heads/fixture.lock", 3 * 3600_000 + 60_000)];
    try {
      const { error } = await refused(["--dry-run"]);
      assert.equal(error?.code, "git_lock_present"); assert.equal(error.locks.length, 2);
      for (const lock of error.locks) assert(error.message.includes(lock.file));
      assert.match(error.message, /6 days/); assert.match(error.message, /3 hours/); assert.match(error.message, /remove only the files named above yourself/i);
    } finally { for (const f of both) fs.unlinkSync(f); }
    // No lock: the preview runs as before.
    assert.equal((await refused(["--dry-run"])).error, undefined);
  });
  await test("git_lock_that_appears_during_the_preview_stops_apply_before_the_transaction", async () => {
    const refs = git(installed, "show-ref"); let lockFile;
    try {
      const { error } = await refused(["--apply", "--yes", "--accept-protocol"], { verifySignature: (...args) => { deps.verifySignature(...args); lockFile = plantLock("index.lock", 1_000); } });
      assert(lockFile, "the preview must reach its signature verifier, after the first check");
      assert.equal(error?.code, "git_lock_present", error?.message.split("\n")[0]);
      assert.equal(git(installed, "rev-parse", "HEAD"), first); assert.equal(git(installed, "show-ref"), refs, "no rollback or verified ref was written");
      for (const name of ["transaction.json", "update.active"]) assert.equal(fs.existsSync(path.join(stateDir(installed), name)), false, `${name} was left behind`);
      assert(fs.existsSync(lockFile), "the lock was removed");
    } finally { if (lockFile) fs.unlinkSync(lockFile); }
  });
  // Gate review of 1.17.1 (truncated-lock-steps): the message names at most eight locks, and its second step
  // said to remove "only the files named above" without a word about the rest. It now says how many are not
  // shown and that repeating the command names them. Still nothing is removed.
  await test("git_lock_message_says_when_some_locks_are_not_shown", async () => {
    const plantMany = count => Array.from({ length: count }, (_, i) => plantLock(`refs/heads/fixture-${i + 1}.lock`));
    const ten = plantMany(10);
    try {
      const { error, logs } = await refused(["--dry-run"]);
      assert.equal(error?.code, "git_lock_present"); assert.equal(error.locks.length, 10, "the error carries every lock"); assert.deepEqual(logs, []);
      assert.equal(error.locks.filter(lock => error.message.includes(lock.file)).length, 8, "eight are named");
      assert.match(error.message, /^ {2}\.\.\. and 2 more, not shown here$/m);
      assert.match(error.message, /^2\. Only if it lists none, remove only the files named above yourself\. Locks not shown here \(2\) are named when you repeat the command\.$/m);
      assert(error.message.split("\n").length <= 16, "still one bounded message");
      for (const file of ten) assert(fs.existsSync(file), "a lock is never removed");
    } finally { for (const file of ten) fs.unlinkSync(file); }
    const eight = plantMany(8);
    try {
      const { error } = await refused(["--dry-run"]);
      assert.equal(error?.code, "git_lock_present"); assert.equal(error.locks.filter(lock => error.message.includes(lock.file)).length, 8);
      assert(!/not shown/.test(error.message), "every lock is named: nothing more to say");
      assert.match(error.message, /^2\. Only if it lists none, remove only the files named above yourself\.$/m);
    } finally { for (const file of eight) fs.unlinkSync(file); }
  });
  // Gate review of 1.17.1 (suggestion: cover the linked-worktree case). In a linked worktree index.lock and
  // HEAD.lock are in that worktree's own Git directory; config, shallow, packed-refs and the refs are shared
  // with the main one. Each lock is reported once, and another worktree's index is not this checkout's.
  await test("git_lock_check_in_a_linked_worktree_reads_its_own_and_the_shared_git_directory", () => {
    const linked = path.join(fixture, "linked-worktree"), planted = [];
    git(installed, "worktree", "add", "--detach", linked, first);
    try {
      const own = gitDirOf(linked), common = gitDirOf(installed);
      assert.notEqual(fs.realpathSync.native(own), fs.realpathSync.native(common), "a linked worktree has a Git directory of its own");
      const lockAt = (dir, name) => { const file = path.join(dir, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, ""); planted.push(file); return file; };
      const mine = [lockAt(own, "index.lock"), lockAt(own, "HEAD.lock")];
      const shared = [lockAt(common, "config.lock"), lockAt(common, "shallow.lock"), lockAt(common, "packed-refs.lock"), lockAt(common, "refs/heads/fixture.lock")];
      const mainIndex = lockAt(common, "index.lock");
      const real = files => files.map(file => fs.realpathSync.native(file)).sort(), found = locks => real(locks.map(lock => lock.file));
      assert.deepEqual(found(updater.gitLocks(linked)), real([...mine, ...shared]), "its own index and HEAD, and the shared locks, each once");
      assert.deepEqual(found(updater.gitLocks(linked, { checkoutOnly: true })), real(mine), "recovery in a linked worktree looks at its own two locks");
      assert.deepEqual(found(updater.gitLocks(installed)), real([mainIndex, ...shared]), "the main worktree does not report the linked one's index or HEAD");
      for (const file of planted) assert(fs.existsSync(file), "a lock is never removed");
    } finally { for (const file of planted) fs.rmSync(file, { force: true }); git(installed, "worktree", "remove", "--force", linked); }
    assert.deepEqual(updater.gitLocks(installed), []);
  });
  await test("wrong_package_hash_refused_before_checkout", async () => {
    await assert.rejects(update(["--repo", installed, "--apply", "--yes", "--accept-protocol"], { ...deps, manifest: async () => ({ momm: "1.1.0", momm_releases: [{ ...release, sha256: "0".repeat(64) }] }) }), /SHA-256/);
    assert.equal(git(installed, "rev-parse", "HEAD"), first);
  });
  await test("local_changes_not_overwritten", async () => {
    write(installed, "keep.txt", "user-owned");
    await assert.rejects(command(["--apply", "--yes", "--accept-protocol"]), /local changes/);
    assert.equal(fs.readFileSync(path.join(installed, "keep.txt"), "utf8"), "user-owned"); fs.unlinkSync(path.join(installed, "keep.txt"));
  });
  // Reported from the field on 20 September 2026: the verified updater stopped on local changes, which is
  // right, and left the person with nothing to do next, which is not. The refusal must name the files,
  // say whether MOMM's own signed files were edited, and give safe choices. It still changes nothing.
  await test("local_changes_refusal_names_the_files_and_offers_safe_ways_forward", async () => {
    write(installed, "momm/scripts/local-note.test.mjs", "// mine\n");
    const tracked = path.join(installed, "momm/SKILL.md"), before = fs.readFileSync(tracked);
    fs.appendFileSync(tracked, "\nmy local edit\n");
    const head = git(installed, "rev-parse", "HEAD"), branches = git(installed, "branch", "--list");
    let error; try { await command(["--apply", "--yes", "--accept-protocol"]); } catch (e) { error = e; }
    try {
      assert(error, "the update must be refused"); assert.equal(error.code, "local_changes");
      assert.match(error.message, /local changes/);
      assert.match(error.message, /momm\/SKILL\.md/); assert.match(error.message, /momm\/scripts\/local-note\.test\.mjs/);
      assert.match(error.message, /untracked/); assert.match(error.message, /modified/);
      assert.match(error.message, /not the signed release/i, "an edited MOMM file means what runs today is not the verified release");
      assert.match(error.message, /switch -c/, "keeping the changes on a branch is offered, as commands the OWNER runs");
      assert.match(error.message, /never stash, overwrite, reset or discard/i);
      assert.deepEqual(error.changes.map(c => c.path).sort(), ["momm/SKILL.md", "momm/scripts/local-note.test.mjs"]);
      // Nothing was touched: same commit, same branches, both local changes still there.
      assert.equal(git(installed, "rev-parse", "HEAD"), head); assert.equal(git(installed, "branch", "--list"), branches);
      assert.equal(fs.readFileSync(path.join(installed, "momm/scripts/local-note.test.mjs"), "utf8"), "// mine\n");
      assert(fs.readFileSync(tracked, "utf8").endsWith("my local edit\n"));
    } finally { fs.writeFileSync(tracked, before); fs.unlinkSync(path.join(installed, "momm/scripts/local-note.test.mjs")); }
  });
  await test("local_changes_refusal_is_bounded_and_inert_for_hostile_file_names", async () => {
    for (let i = 0; i < 40; i++) write(installed, `junk/file-${i}.txt`, "x");
    write(installed, "junk/$(touch PWNED) `x` & echo.txt", "x");
    let error; try { await command(["--apply", "--yes", "--accept-protocol"]); } catch (e) { error = e; }
    try {
      assert.equal(error?.code, "local_changes"); assert(error.message.length < 6000, "bounded message");
      assert.match(error.message, /and \d+ more/); assert.equal(fs.existsSync(path.join(installed, "PWNED")), false);
      assert(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(error.message));
    } finally { fs.rmSync(path.join(installed, "junk"), { recursive: true, force: true }); }
  });
  await test("pinned_channel_requires_explicit_version", async () => {
    await command(["--channel", "pinned"]);
    await assert.rejects(command(["--dry-run"]), /Pinned channel/);
    await command(["--channel", "stable"]);
  });
  await test('main_channel_never_ignores_explicit_version', async () => {
    await assert.rejects(command(['--channel', 'main', '--version', '1.1.0', '--dry-run']), /cannot be combined/);
    await command(['--channel', 'main']);
    await assert.rejects(command(['--version', '1.1.0', '--dry-run']), /cannot be combined/);
    await command(['--channel', 'stable']);
  });
  await test('existing_update_claim_is_preserved_even_when_incomplete', async () => {
    const claim = path.join(stateDir(installed), 'update.active');
    fs.writeFileSync(claim, '');
    try { await assert.rejects(command(['--channel', 'pinned']), /Existing update claim/); assert.equal(fs.readFileSync(claim, 'utf8'), ''); }
    finally { fs.unlinkSync(claim); }
  });
  await test("ignore_rule_change_cannot_strand_existing_private_files", async () => {
    write(installed, "user-cache/private.txt", "user-owned ignored bytes");
    await assert.rejects(command(["--apply", "--yes", "--accept-protocol"]), /Ignore rules change/);
    assert.equal(git(installed, "rev-parse", "HEAD"), first);
    assert.equal(fs.readFileSync(path.join(installed, "user-cache/private.txt"), "utf8"), "user-owned ignored bytes");
    assert.equal(fs.existsSync(path.join(stateDir(installed), "transaction.json")), false);
    fs.unlinkSync(path.join(installed, "user-cache/private.txt")); fs.rmdirSync(path.join(installed, "user-cache"));
  });
  await test("ledger_stays_ignored_through_sibling_ignore_change_and_reverse_checkout", () => {
    const repo = path.join(fixture, "preservation");
    fs.mkdirSync(repo);
    git(repo, "init");
    write(repo, ".gitignore", ".ensemble_reviews/\nscratch/\n");
    const original = commit(repo, "Ignore the fixture ledger");
    write(repo, "sibling/.gitignore", "*.tmp\n");
    write(repo, ".gitignore", ".ensemble_reviews/\nscratch/\nnew-cache/\n");
    const safe = commit(repo, "Add unrelated ignore rules");
    const relative = ".ensemble_reviews/review-log.jsonl";
    write(repo, relative, '{"synthetic":true}\n');
    const file = path.join(repo, relative);
    if (process.platform !== "win32") fs.chmodSync(file, 0o640);
    const before = fs.statSync(file);
    const bytes = fs.readFileSync(file);
    fs.appendFileSync(path.join(repo, ".git", "info", "exclude"), "\nprivate-local.txt\n");
    const excludes = path.join(fixture, "user-excludes");
    fs.writeFileSync(excludes, "private-global.txt\n");
    git(repo, "config", "core.excludesFile", path.relative(repo, excludes));
    write(repo, "private-local.txt", "synthetic local exclude\n");
    write(repo, "private-global.txt", "synthetic global exclude\n");
    write(repo, "new-cache/private.txt", "synthetic new evidence\n");
    assert.throws(() => updater.assertIgnoredFilesPreserved(repo, repo, safe, original), /Refusing checkout/, "reverse direction would expose newer private files");
    assert.equal(git(repo, "rev-parse", "HEAD"), safe);
    assert.equal(fs.readFileSync(path.join(repo, "new-cache/private.txt"), "utf8"), "synthetic new evidence\n");
    fs.unlinkSync(path.join(repo, "new-cache/private.txt"));
    fs.rmdirSync(path.join(repo, "new-cache"));
    const nested = path.join(repo, "scratch");
    fs.mkdirSync(nested);
    git(nested, "init");
    write(nested, "synthetic.txt", "synthetic ignored repository\n");
    const nestedCommit = commit(nested, "Ignored checkout");
    if (process.platform !== "win32") write(repo, ".ensemble_reviews/a:b", "synthetic POSIX file with a colon\n");
    updater.assertIgnoredFilesPreserved(repo, repo, safe, original);
    git(repo, "checkout", "--no-overwrite-ignore", "--detach", original);
    updater.assertIgnoredFilesPreserved(repo, repo, original, safe);
    git(repo, "checkout", "--no-overwrite-ignore", "--detach", safe);
    const after = fs.statSync(file);
    assert.deepEqual(fs.readFileSync(file), bytes);
    assert.equal(after.mode, before.mode);
    assert.equal(git(nested, "rev-parse", "HEAD"), nestedCommit);
    if (before.ino) assert.equal(after.ino, before.ino, "the private file stays the same filesystem object");
    assert.equal(git(repo, "status", "--porcelain"), "");
    assert.throws(() => updater.assertIgnoredFilesPreserved(repo, repo, safe, "a".repeat(40)), /could not verify/);

    // Compute blocked targets in another checkout. Never materialize them over the private fixture.
    const targets = path.join(fixture, "preservation-targets");
    git(fixture, "clone", repo, targets);
    git(targets, "checkout", "--detach", safe);
    git(targets, "mv", ".gitignore", "ignore-notes.txt");
    const renamed = commit(targets, "Remove ignore coverage through rename");
    assert.throws(() => updater.assertIgnoredFilesPreserved(repo, targets, safe, renamed), /could not verify/);
    git(targets, "checkout", "--detach", safe);
    write(targets, ".gitignore", ".ensemble_reviews/*\n!.ensemble_reviews/.gitignore\nscratch/\nnew-cache/\n");
    write(targets, ".ensemble_reviews/.gitignore", "!review-log.jsonl\n");
    const negated = commit(targets, "Reinclude a private file through nested rules");
    assert.throws(() => updater.assertIgnoredFilesPreserved(repo, targets, safe, negated), /could not verify/);
    git(targets, "checkout", "--detach", safe);
    write(targets, "sibling/.gitignore", "*.tmp\n*.bak\n");
    write(targets, relative, "public fixture collision\n");
    git(targets, "add", "-f", "--", relative);
    const collision = commit(targets, "Track a formerly ignored path");
    assert.throws(() => updater.assertIgnoredFilesPreserved(repo, targets, safe, collision), /could not verify/);
    git(targets, "checkout", "--detach", safe);
    write(targets, "sibling/.gitignore", "*.tmp\n*.bak\n");
    write(targets, ".ensemble_reviews", "public fixture obstructs the directory\n");
    git(targets, "add", "-f", "--", ".ensemble_reviews");
    const ancestor = commit(targets, "Track the parent as a file");
    assert.throws(() => updater.assertIgnoredFilesPreserved(repo, targets, safe, ancestor), /could not verify/);
    assert.deepEqual(fs.readFileSync(file), bytes);
    assert.equal(fs.statSync(file).mode, before.mode);
    assert.equal(git(repo, "rev-parse", "HEAD"), safe);
  });
  await test("pre_checkout_failure_preserves_attached_branch", async () => {
    const branch = git(installed, "symbolic-ref", "--short", "HEAD");
    // A ref lock used to cause this failure; since 1.17.1 (R8) a lock is refused before the transaction starts.
    // A ref beneath the name the updater promotes to makes the same step fail: refs/momm/verified cannot be
    // a ref and a folder at once.
    git(installed, "update-ref", "refs/momm/verified/blocker", first);
    try {
      await assert.rejects(command(["--apply", "--yes", "--accept-protocol"]), /Previous installation restored/);
    } finally { git(installed, "update-ref", "-d", "refs/momm/verified/blocker"); }
    assert.equal(git(installed, "rev-parse", "HEAD"), first);
    assert.equal(git(installed, "symbolic-ref", "--short", "HEAD"), branch);
  });
  await test("relink_failure_restores_previous_installation", async () => {
    let attempts = 0;
    await assert.rejects(update(["--repo", installed, "--apply", "--yes", "--accept-protocol"], { ...deps, reinstall: () => { if (++attempts === 1) throw new Error("fixture relink failure"); } }), /Previous installation restored/);
    assert.equal(git(installed, "rev-parse", "HEAD"), first); assert.equal(attempts, 2);
    assert.equal(fs.existsSync(path.join(stateDir(installed), "transaction.json")), false);
  });
  await test("failed_apply_preserves_new_private_data_and_keeps_recovery_retryable", async () => {
    const cache = path.join(installed, "new-cache");
    const held = path.join(fixture, "held-new-cache");
    const journal = path.join(stateDir(installed), "transaction.json");
    try {
      await assert.rejects(update(["--repo", installed, "--apply", "--yes", "--accept-protocol"], {
        ...deps, reinstall() {
          assert.equal(git(installed, "rev-parse", "HEAD"), second);
          write(installed, "new-cache/private.txt", "new synthetic private data");
          throw new Error("synthetic installer failure");
        },
      }), /Automatic recovery incomplete: .*Refusing checkout.*keep the journal/);
      assert.equal(git(installed, "rev-parse", "HEAD"), second);
      assert.equal(readLock(installed).current.commit, first);
      assert.equal(JSON.parse(fs.readFileSync(journal, "utf8")).candidate, second);
      assert.equal(fs.readFileSync(path.join(cache, "private.txt"), "utf8"), "new synthetic private data");
    } finally {
      if (fs.existsSync(cache)) fs.renameSync(cache, held);
      if (fs.existsSync(journal)) await command(["--rollback", "--yes"]);
    }
    assert.equal(git(installed, "rev-parse", "HEAD"), first);
    assert.equal(fs.existsSync(journal), false);
    assert.equal(fs.readFileSync(path.join(held, "private.txt"), "utf8"), "new synthetic private data");
  });
  await test("post_relink_wrong_commit_is_not_success", async () => {
    await assert.rejects(update(["--repo", installed, "--apply", "--yes", "--accept-protocol"], { ...deps, reinstall: () => { git(installed, "checkout", "--detach", first); } }), /Checkout changed during harness replay/);
    assert.equal(readLock(installed).current.commit, first);
  });
  await test("apply_relinks_exact_saved_target_and_retains_hashed_previous", async () => {
    await command(["--apply", "--yes", "--accept-protocol"]);
    const lock = readLock(installed);
    assert.equal(git(installed, "rev-parse", "HEAD"), second); assert.equal(lock.current.verified, true);
    assert.equal(lock.previous.current.commit, first); assert.equal(lock.previous.current.tree_sha256, treeHash(installed, first));
    assert.equal(lock.current.dispatcher_sha256, hash(fs.readFileSync(path.join(installed, "momm/scripts/multi-review.mjs"))));
    assert.equal(git(installed, 'rev-parse', 'refs/momm/verified'), second, 'promotion must create the verified ref');
    git(installed, 'fsck', '--connectivity-only');
  });
  await test('adding_harness_preserves_matching_verified_release_provenance', () => {
    const thirdHarness = path.join(fixture, 'third-harness');
    run(process.execPath, ['momm/scripts/install.mjs', '--links-only', '--custom-dir', thirdHarness], installed);
    assert.equal(provenance(installed).release_verified, true);
  });
  await test("mixed_harness_scopes_do_not_expand_on_update", () => {
    assert.equal(fs.existsSync(path.join(custom, "sibling")), false);
    assert.equal(fs.realpathSync(path.join(secondHarness, "sibling")), fs.realpathSync(path.join(installed, "sibling")));
  });
  await test("changed_loaded_helper_invalidates_release_provenance", () => {
    assert.equal(provenance(installed).release_verified, true);
    const helper = path.join(installed, "momm/scripts/update.mjs"), original = fs.readFileSync(helper);
    fs.appendFileSync(helper, "\n// local change\n");
    assert.equal(provenance(installed).release_verified, false); fs.writeFileSync(helper, original);
  });
  await test("post_rollback_wrong_commit_retains_recovery_journal", async () => {
    await assert.rejects(update(["--repo", installed, "--rollback", "--yes"], { log, reinstall: () => { git(installed, "checkout", "--detach", second); } }), /Checkout changed during harness replay/);
    assert.equal(fs.existsSync(path.join(stateDir(installed), "transaction.json")), true);
  });
  // R8: a rollback needs the index and HEAD, so a lock on either is reported before it starts, and the
  // pending transaction is kept for the retry. A lock the checkout does not use never holds recovery up.
  await test("rollback_reports_a_git_lock_it_needs_and_keeps_the_pending_transaction", async () => {
    const journal = path.join(stateDir(installed), "transaction.json"), journalBytes = fs.readFileSync(journal), receipt = fs.readFileSync(lockPath);
    for (const name of ["index.lock", "HEAD.lock"]) {
      const lockFile = plantLock(name);
      try {
        const { error } = await refused(["--rollback", "--yes"], { reinstall() { throw new Error("fixture: the harness replay must not start"); } });
        assert.equal(error?.code, "git_lock_present", `${name}: ${error?.message.split("\n")[0]}`);
        assert(sameFile(error.locks[0].file, lockFile)); assert.match(error.message, /6 days/); assert.match(error.message, /does not prove/i);
        assert.match(error.message, /Then retry recovery: node "[^"]+update\.mjs" --rollback --yes/, "the retry names the recovery command");
        assert.deepEqual(fs.readFileSync(journal), journalBytes, "transaction.json changed"); assert.deepEqual(fs.readFileSync(lockPath), receipt, "momm.lock changed");
        assert.equal(git(installed, "rev-parse", "HEAD"), second); assert.equal(git(installed, "status", "--porcelain"), "", "the checkout was touched");
        assert(fs.existsSync(lockFile), "the lock was removed"); assert.equal(fs.existsSync(path.join(stateDir(installed), "update.active")), false, "the update claim was left behind");
      } finally { fs.unlinkSync(lockFile); }
    }
    const unrelated = [plantLock("config.lock"), plantLock("shallow.lock"), plantLock("refs/heads/fixture.lock")];
    try {
      // Reaches the checkout and the harness replay, as the test above does without any lock.
      const { error } = await refused(["--rollback", "--yes"], { reinstall: () => { git(installed, "checkout", "--detach", second); } });
      assert.match(error?.message ?? "", /Checkout changed during harness replay/);
      for (const f of unrelated) assert(fs.existsSync(f), "a lock is never removed");
    } finally { for (const f of unrelated) fs.unlinkSync(f); }
    assert.equal(fs.existsSync(journal), true); assert.equal(git(installed, "rev-parse", "HEAD"), second);
  });
  await test("offline_rollback_uses_retained_runner_and_original_links", () => {
    // The recovery runner reads no manifest and needs no signature service.
    const alias = path.join(fixture,"recovery-alias");
    fs.symlinkSync(stateDir(installed),alias,process.platform==='win32'?'junction':'dir');
    try { assert.match(run(process.execPath, [path.join(alias, "update.mjs"), "--rollback", "--yes"], installed), /Rollback verified/); }
    finally { fs.unlinkSync(alias); }
    assert.equal(git(installed, "rev-parse", "HEAD"), first); assert.equal(readLock(installed).previous, null);
    assert.equal(fs.existsSync(path.join(stateDir(installed),"transaction.json")),false);
    assert.equal(fs.realpathSync(path.join(custom, "momm")), fs.realpathSync(path.join(installed, "momm")));
  });
  await test("daily_check_once_and_optouts_make_zero_requests", async () => {
    let requests = 0; const fetcher = async () => { requests++; return { ok: true, text: async () => JSON.stringify({ momm: "1.1.0" }) }; };
    const opts = { root: installed, fetcher, now: 100000000, env: {} };
    assert.equal(await dailyCheck("1.0.0", opts), "1.1.0");
    assert.equal(await dailyCheck("1.0.0", opts), null);
    for (const env of [{ DO_NOT_TRACK: "1" }, { NO_UPDATE_CHECK: "1" }, { MOMM_NO_UPDATE_CHECK: "true" }]) {
      assert.equal(await dailyCheck("1.0.0", { ...opts, now: 200000000, env }), null);
    }
    assert.equal(requests, 1); assert.equal(updateCheckDisabled({ NO_UPDATE_CHECK: "0", DO_NOT_TRACK: "1" }), true);
  });
  await test("argument_conflicts_and_auto_update_rejected", () => {
    for (const args of [["--auto-update"], ["--apply", "--dry-run"], ["--rollback", "--version", "1.0.0"], ["--channel", "unsafe"], ["--yes"]]) assert.throws(() => parse(args));
  });
  await test("interrupted_daily_claim_recovers_without_stealing_live_claim", async () => {
    const claim = path.join(stateDir(installed), "version-check.active");
    let requests = 0;
    const opts = { root: installed, env: {}, now: 400000000, fetcher: async () => { requests++; return { ok: true, text: async () => JSON.stringify({ momm: "1.1.0" }) }; } };
    fs.writeFileSync(claim, ""); fs.utimesSync(claim, new Date(0), new Date(0));
    assert.equal(await dailyCheck("1.0.0", opts), "1.1.0"); assert.equal(requests, 1);
    fs.writeFileSync(claim, JSON.stringify({ pid: process.pid }));
    assert.equal(await dailyCheck("1.0.0", { ...opts, now: 500000000 }), null); assert.equal(requests, 1);
    assert.equal(JSON.parse(fs.readFileSync(claim)).pid, process.pid); fs.unlinkSync(claim);
  });
  await test("trust_environment_cannot_override_roots_or_git_repository", () => {
    const env = signingEnv({ Path: "fixture", GIT_CONFIG: "attacker-config", git_config_parameters: "attacker", GIT_DIR: "other-repo", GIT_CONFIG_COUNT: "1", GITSIGN_FULCIOROOT: "attacker.pem", SIGSTORE_ROOT_FILE: "attacker" });
    assert.equal(env.GIT_CONFIG, process.platform === "win32" ? "NUL" : "/dev/null");
    for (const k of ["git_config_parameters", "GIT_DIR", "GIT_CONFIG_COUNT", "GITSIGN_FULCIOROOT", "SIGSTORE_ROOT_FILE"]) assert.equal(env[k], undefined);
    assert.equal(env.Path, "fixture");
  });
  await test("archive_install_links_but_reports_updater_unavailable", () => {
    const archive = path.join(fixture, "archive"), destination = path.join(fixture, "archive-harness");
    for (const file of [...reviewerInstallerFiles, "momm/SKILL.md", "momm/scripts/multi-review.mjs", "momm/scripts/installations.mjs", "momm/scripts/install.mjs", "momm/scripts/update.mjs", "momm/scripts/bootstrap.mjs"]) write(archive, file, fs.readFileSync(path.join(installed, file)));
    const output = JSON.parse(run(process.execPath, ["momm/scripts/install.mjs", "--links-only", "--custom-dir", destination], archive));
    assert.equal(output.installation.updater_available, false);
    assert(['ready_to_verify', 'prerequisites_missing'].includes(output.update_readiness.status));
    assert.equal(output.update_readiness.signature_verified, false);
    assert.equal(fs.realpathSync(path.join(destination, "momm")), fs.realpathSync(path.join(archive, "momm")));
  });
  // ---- --check-all (fakes only: no CLI launched, no network) ----
  const checkFixture = path.join(fixture, "check-all");
  const voltaBin = path.join(checkFixture, ".volta", "bin"), plainBin = path.join(checkFixture, "bin"), project = path.join(checkFixture, "project");
  fs.mkdirSync(voltaBin, { recursive: true }); fs.mkdirSync(plainBin); fs.mkdirSync(path.join(project, ".ensemble_reviews"), { recursive: true });
  for (const [dir, name] of [[voltaBin, "codex"], [plainBin, "claude"], [plainBin, "copilot"]]) for (const file of [name, `${name}.cmd`]) { fs.writeFileSync(path.join(dir, file), "@echo fixture\n"); fs.chmodSync(path.join(dir, file), 0o755); }
  fs.writeFileSync(path.join(project, ".ensemble_reviews", "review-log.jsonl"), [
    JSON.stringify({ timestamp: "2026-09-10T10:00:00.000Z", run_id: "rev_a", reviewer_status: { claude: "success", codex: "timeout" } }),
    JSON.stringify({ event: "split", timestamp: "2026-09-13T00:00:00.000Z", reviewer_status: { claude: "success" } }),
    "not json at all",
    JSON.stringify({ timestamp: "2026-09-12T22:45:30.000Z", run_id: "rev_b", reviewer_status: { claude: "success", codex: "error", grok: "success" } }),
    JSON.stringify({ timestamp: "2026-09-11T09:00:00.000Z", run_id: "rev_c", reviewer_status: { claude: "invalid_output", grok: "success" } }),
  ].join("\n") + "\n");
  const versions = { codex: "codex-cli 0.154.0", claude: "2.1.270 (Claude Code)", copilot: "1.0.83", grok: "grok 1.0.30 (04b7ffed98c6)", agy: "1.2.2" };
  const fakeExec = (log = []) => async (command, args) => {
    const name = path.basename(command).replace(/\.exe$/i, ""); log.push([name, ...args]);
    if (name === "gemini") return { code: -1, stdout: "", stderr: "spawnSync gemini ENOENT", error: { code: "ENOENT" } };
    if (args[0] === "--version") return { code: 0, stdout: `${versions[name]}\n`, stderr: "" };
    if (name === "grok" && args.join(" ") === "update --check --stable --json") return { code: 0, stdout: JSON.stringify({ currentVersion: "1.0.30", latestVersion: "1.0.31", updateAvailable: true }), stderr: "" };
    return { code: 1, stdout: "", stderr: `unexpected fake call ${name} ${args.join(" ")}` };
  };
  const npmLatest = { "@openai%2fcodex": "0.155.0", "@anthropic-ai%2fclaude-code": "2.1.270", "@google%2fgemini-cli": "0.60.0", "@github%2fcopilot": "1.0.84" };
  const fakeFetcher = (urls = []) => async url => { urls.push(url); const m = /^https:\/\/registry\.npmjs\.org\/([^/]+)\/latest$/.exec(url); return m && npmLatest[m[1]] ? { ok: true, status: 200, text: async () => JSON.stringify({ name: decodeURIComponent(m[1]), version: npmLatest[m[1]] }) } : { ok: false, status: 404, text: async () => "" }; };
  const checkDeps = extra => ({ ...deps, env: { PATH: [voltaBin, plainBin].join(path.delimiter), LOCALAPPDATA: path.join(checkFixture, "localappdata") }, home: path.join(checkFixture, "home"), cwd: project, ...extra });
  await test("unknown_installed_skill_version_is_not_reported_current", async () => {
    for (const version of [null, "unknown", "broken-version"]) {
      const report = await checkAll(installed, { channel: "stable", current: { version } }, checkDeps({ manifest: async () => ({ momm: "1.16.0" }), exec: fakeExec(), fetcher: fakeFetcher() }));
      assert.equal(report.skill.update_available, null);
      assert.match(checkAllTable(report).split("\n")[0], /not compared$/);
    }
  });
  await test("check_all_json_reports_scopes_versions_ownership_and_last_reviews_with_fakes_only", async () => {
    const calls = [], urls = [], logs = [];
    const report = await update(["--repo", installed, "--check-all", "--json"], checkDeps({ exec: fakeExec(calls), fetcher: fakeFetcher(urls), log: s => logs.push(s) }));
    assert.equal(logs.length, 1, "--json prints exactly one JSON document and no network notice");
    assert.deepEqual(JSON.parse(logs[0]).clis.map(c => c.cli), [...report.clis.map(c => c.cli)]);
    assert.equal(report.schema, "momm-check-all/1");
    assert.equal(report.skill.installed, readLock(installed).current.version); assert.equal(report.skill.published, "1.1.0"); assert.equal(report.skill.update_available, true);
    assert.deepEqual(report.installations.custom_dirs, readLock(installed).custom_dirs); assert.equal(report.installations.custom_dirs.length, 3);
    assert.deepEqual(report.installations.targets, []); assert.equal(report.installations.scopes.filter(s => s.target === "custom").length, 3);
    const by = Object.fromEntries(report.clis.map(c => [c.cli, c]));
    assert.deepEqual(Object.keys(by).sort(), ["antigravity", "claude", "codex", "copilot", "gemini", "grok"]);
    assert.equal(by.codex.installed, "0.154.0"); assert.equal(by.codex.latest, "0.155.0"); assert.equal(by.codex.update_available, true);
    assert.equal(by.codex.package_manager_owned, true); assert.equal(by.codex.manager, "volta"); assert.match(by.codex.update_command, /volta/);
    assert.equal(by.claude.installed, "2.1.270"); assert.equal(by.claude.latest, "2.1.270"); assert.equal(by.claude.update_available, false); assert.equal(by.claude.package_manager_owned, false); assert.equal(by.claude.update_command, "claude update");
    assert.equal(by.gemini.installed, "not installed"); assert.equal(by.gemini.latest, "0.60.0"); assert.equal(by.gemini.update_available, null); assert.equal(by.gemini.path, null);
    assert.equal(by.grok.installed, "1.0.30"); assert.equal(by.grok.latest, "1.0.31"); assert.equal(by.grok.update_available, true); assert.equal(by.grok.latest_source, "grok update --check --stable --json");
    assert.equal(by.antigravity.installed, "1.2.2"); assert.equal(by.antigravity.latest, "unknown"); assert.equal(by.antigravity.binary, "agy");
    assert.deepEqual(by.claude.last_successful_review, { timestamp: "2026-09-12T22:45:30.000Z", run_id: "rev_b" });
    assert.deepEqual(by.grok.last_successful_review, { timestamp: "2026-09-12T22:45:30.000Z", run_id: "rev_b" });
    assert.equal(by.codex.last_successful_review, null); assert.equal(report.reviews.runs, 3);
    assert.deepEqual(urls.sort(), Object.keys(npmLatest).sort().map(p => `https://registry.npmjs.org/${p}/latest`), "only the four npm latest documents are fetched");
    assert(calls.every(c => c[1] === "--version" || c.join(" ") === "grok update --check --stable --json"), "only version and check-only commands run");
    assert.equal(report.pending_recovery, false);
  });
  await test("check_all_table_names_not_installed_routes_custom_dirs_and_managers", async () => {
    const logs = [];
    await update(["--repo", installed, "--check-all"], checkDeps({ exec: fakeExec(), fetcher: fakeFetcher(), log: s => logs.push(s) }));
    const text = logs.join("\n");
    assert.match(logs[0], /^Network:/); assert(text.includes("not installed")); assert(text.includes("volta (package manager)"));
    for (const d of readLock(installed).custom_dirs) assert(text.includes(d), `custom dir listed: ${d}`);
    assert(text.includes("2026-09-12T22:45:30.000Z")); assert(text.includes("never")); assert(text.includes("0.154.0 *"));
    assert(!/registry\.npmjs\.org.*Network/.test(text));
  });
  await test("check_all_tolerates_missing_review_log_and_unreachable_registry", async () => {
    const report = await update(["--repo", installed, "--check-all", "--json"], checkDeps({ exec: fakeExec(), fetcher: async () => ({ ok: false, status: 503, text: async () => "" }), cwd: checkFixture, log() {} }));
    assert.equal(report.reviews.present, false); assert.equal(report.reviews.runs, 0);
    const codex = report.clis.find(c => c.cli === "codex");
    assert.equal(codex.latest, "unknown"); assert.match(codex.error, /HTTP 503/); assert.equal(codex.installed, "0.154.0"); assert.equal(codex.update_available, null);
  });
  await test("check_all_is_read_only_and_json_needs_it", () => {
    for (const args of [["--json"], ["--check-all", "--apply"], ["--check-all", "--dry-run"], ["--check-all", "--channel", "main"], ["--check-all", "--version", "1.1.0"]]) assert.throws(() => parse(args), /check-all|--json/);
    assert.throws(() => parse(["--check-all", "--yes"]));
    assert.deepEqual(parse(["--check-all", "--json"]), { check_all: true, json: true });
  });
  // ---- 1.16 release-gate findings against --check-all (fakes only) ----
  const only = (cli, reply) => async (command, args) => path.basename(command).replace(/\.exe$/i, "") === cli && args[0] === "--version" ? reply : fakeExec()(command, args);
  await test("check_all_accepts_repo_and_names_it_in_the_exclusive_mode_error", () => {
    assert.deepEqual(parse(["--check-all", "--json", "--repo", installed]), { check_all: true, json: true, repo: installed });
    assert.throws(() => parse(["--check-all", "--apply"]), /--json and --repo/);
  });
  const historyDir = path.join(checkFixture, "history");
  const history = lines => { fs.mkdirSync(path.join(historyDir, ".ensemble_reviews"), { recursive: true }); fs.writeFileSync(path.join(historyDir, ".ensemble_reviews", "review-log.jsonl"), lines.join("\n") + "\n"); return lastSuccessfulReviews(historyDir); };
  const good = { timestamp: "2026-09-02T00:00:00.000Z", run_id: "rev_ok", reviewer_status: { grok: "success" } };
  await test("null_and_non_object_history_records_are_skipped_not_fatal", () => {
    const r = history(["null", "42", "\"text\"", "[1,2]", JSON.stringify({ timestamp: "2026-09-01T00:00:00.000Z", reviewer_status: null }), JSON.stringify({ timestamp: "2026-09-01T00:00:00.000Z", reviewer_status: ["grok"] }), JSON.stringify(good)]);
    assert.equal(r.runs, 1); assert.deepEqual(r.routes.grok, { timestamp: good.timestamp, run_id: "rev_ok" });
  });
  await test("unparseable_timestamp_never_locks_a_route", () => {
    const r = history([JSON.stringify({ ...good, timestamp: "not a date", run_id: "rev_bad" }), JSON.stringify(good), JSON.stringify({ ...good, timestamp: "garbage", run_id: "rev_bad2" })]);
    assert.deepEqual(r.routes.grok, { timestamp: good.timestamp, run_id: "rev_ok" }); assert.equal(r.runs, 1);
  });
  await test("shell_metacharacter_paths_are_quoted_for_the_windows_shell", () => {
    const dir = path.join(checkFixture, "meta&chars(1)"); fs.mkdirSync(dir, { recursive: true });
    const win = process.platform === "win32", probe = path.join(dir, win ? "probe.cmd" : "probe");
    fs.writeFileSync(probe, win ? "@echo probe 9.9.9\r\n" : "#!/bin/sh\necho probe 9.9.9\n"); fs.chmodSync(probe, 0o755);
    const r = captureExec(probe, ["--version"]);
    assert.equal(r.code, 0, `a launcher under a metacharacter path must run: ${r.stderr}`); assert.match(r.stdout, /probe 9\.9\.9/);
  });
  await test("windows_bare_command_is_never_resolved_from_the_current_directory", () => {
    // Gate-3 [63]: cmd.exe searches the working directory before PATH, so a launcher
    // planted in a reviewed project ran during the read-only --check-all.
    if (process.platform !== "win32") return;
    const dir = path.join(checkFixture, "planted-cwd"); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "mommgate3planted.cmd"), "@echo PLANTED 9.9.9\r\n");
    // A child with the protective variable removed models a plain user shell; the
    // host running this suite may already export it and hide the defect.
    const child = path.join(checkFixture, "planted-child.mjs"), env = { ...process.env };
    for (const key of Object.keys(env)) if (key.toLowerCase() === "nodefaultcurrentdirectoryinexepath") delete env[key];
    fs.writeFileSync(child, `import { captureExec } from ${JSON.stringify(new URL("./update.mjs", import.meta.url).href)};\nprocess.stdout.write(JSON.stringify(captureExec("mommgate3planted", ["--version"])));\n`);
    const p = spawnSync(process.execPath, [child], { cwd: dir, env, encoding: "utf8", windowsHide: true, timeout: 30_000 });
    assert.equal(p.status, 0, p.stderr); const r = JSON.parse(p.stdout);
    assert.doesNotMatch(r.stdout, /PLANTED/, "a same-named launcher in the working directory must not run"); assert.notEqual(r.code, 0);
  });
  await test("windows_git_is_never_resolved_from_the_working_directory", () => {
    // Gate-4 [1] class: a direct spawn of a bare name tries the working directory BEFORE
    // PATH unless the CALLING process carries NoDefaultCurrentDirectoryInExePath. The child
    // runs without it, like a plain user shell; the planted git.exe is a copy of node.exe.
    if (process.platform !== "win32") return;
    const dir = path.join(checkFixture, "planted-git"); fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(process.execPath, path.join(dir, "git.exe"));
    const child = path.join(checkFixture, "planted-git-child.mjs"), env = { ...process.env };
    for (const key of Object.keys(env)) if (key.toLowerCase() === "nodefaultcurrentdirectoryinexepath") delete env[key];
    // Gate-5 [61]: importing update.mjs sets the variable again (the inline launch guard), and that
    // alone keeps the working directory out of the search, so the resolver went untested. The child
    // removes it after the import and reports that it is gone: run() must pass on resolveTool alone.
    fs.writeFileSync(child, `import { run } from ${JSON.stringify(new URL("./update.mjs", import.meta.url).href)};\ndelete process.env.NoDefaultCurrentDirectoryInExePath;\nprocess.stdout.write(JSON.stringify({ guard: process.env.NoDefaultCurrentDirectoryInExePath ?? null, out: run("git", ["--version"], process.cwd()) }));\n`);
    const p = spawnSync(process.execPath, [child], { cwd: dir, env, encoding: "utf8", windowsHide: true, timeout: 30_000 });
    assert.equal(p.status, 0, p.stderr); const r = JSON.parse(p.stdout);
    assert.equal(r.guard, null, "the child must run without the launch guard, or the resolver is not what is being tested");
    assert.match(r.out, /^git version /, `the planted executable answered: ${r.out.trim()}`);
  });
  await test("windows_run_resolves_a_tool_on_the_path_given_to_the_child", () => {
    // Gate-5 [58]: run() resolved against the parent's PATH while spawnSync searched options.env,
    // so a tool present only on the child's PATH was refused as missing before it was started.
    if (process.platform !== "win32") return;
    const tools = path.join(checkFixture, "child-path-tools"), work = path.join(checkFixture, "child-path-work"); fs.mkdirSync(tools, { recursive: true }); fs.mkdirSync(work, { recursive: true });
    fs.copyFileSync(process.execPath, path.join(tools, "mommgate5probe.exe")); // harmless stand-in executable
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key.toLowerCase() === "path") delete env[key];
    env.PATH = tools;
    assert.match(run("mommgate5probe", ["--version"], work, { env }), /^v\d+\./);
    assert.throws(() => run("mommgate5probe", ["--version"], work), e => e.code === "ENOENT", "absent from the parent PATH: still refused without the child environment");
    // The working-directory rule holds for the child's PATH as well.
    fs.copyFileSync(process.execPath, path.join(work, "mommgate5planted.exe"));
    assert.throws(() => run("mommgate5planted", ["--version"], work, { env: { ...env, PATH: work } }), e => e.code === "ENOENT");
  });
  await test("windows_installers_never_run_a_harness_launcher_planted_in_the_working_directory", () => {
    // Both installers probe `gemini --version` through cmd.exe, which looks in the working
    // directory first. Dry run with one explicit target: nothing is linked or recorded.
    if (process.platform !== "win32") return;
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (["nodefaultcurrentdirectoryinexepath", "path"].includes(key.toLowerCase())) delete env[key];
    for (const [label, installer] of [["root", new URL("../../install.mjs", import.meta.url)], ["momm", new URL("./install.mjs", import.meta.url)]]) {
      const dir = path.join(checkFixture, `planted-installer-${label}`), onPath = path.join(checkFixture, `planted-installer-${label}-path`);
      fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(onPath, { recursive: true });
      fs.writeFileSync(path.join(dir, "gemini.cmd"), '@echo 9.9.9\r\n@echo ran> "%~dp0planted-marker.txt"\r\n');
      // 1.17.3: the installers now look for the command on PATH before they start it, so the child is given
      // a PATH of one folder holding a stand-in gemini.cmd. The probe through cmd.exe therefore still runs
      // (the marker beside the stand-in proves it), and this machine's own gemini is never started.
      fs.writeFileSync(path.join(onPath, "gemini.cmd"), '@echo 9.9.9\r\n@echo ran> "%~dp0path-marker.txt"\r\n');
      const p = spawnSync(process.execPath, [fileURLToPath(installer), "--target", "gemini", "--dry-run"], { cwd: dir, env: { ...env, PATH: onPath }, encoding: "utf8", windowsHide: true, timeout: 60_000 });
      assert.notEqual(p.status, null, `${label}: installer did not finish: ${p.error?.message}`);
      assert.equal(fs.existsSync(path.join(onPath, "path-marker.txt")), true, `${label} installer did not start the gemini.cmd on its PATH, so the working-directory rule was not exercised`);
      assert.equal(fs.existsSync(path.join(dir, "planted-marker.txt")), false, `${label} installer ran the gemini.cmd planted in its working directory`);
    }
  });
  await test("installer_keeps_its_link_report_when_the_readiness_probe_throws", () => {
    // Gate-4 [5]: readiness() reads process.cwd(), which throws ENOENT (uv_cwd) on POSIX when
    // the working directory was deleted under the process. The preload models exactly that.
    // Dry run into a disposable custom directory: nothing is linked or recorded.
    const dir = path.join(checkFixture, "readiness-throws"), parent = path.join(dir, "skills"); fs.mkdirSync(parent, { recursive: true });
    const pre = path.join(dir, "deleted-cwd.mjs"), runner = path.join(dir, "runner.mjs");
    fs.writeFileSync(pre, "globalThis.__deleteCwd = () => { process.cwd = () => { throw Object.assign(new Error('ENOENT: no such file or directory, uv_cwd'), { code: 'ENOENT', syscall: 'uv_cwd' }); }; };\n");
    for (const installer of [new URL("../../install.mjs", import.meta.url), new URL("./install.mjs", import.meta.url)]) {
      fs.writeFileSync(runner, `import ${JSON.stringify(pathToFileURL(pre).href)};\nprocess.argv.splice(2, 0, "--custom-dir", ${JSON.stringify(parent)}, "--dry-run");\nglobalThis.__deleteCwd();\nawait import(${JSON.stringify(installer.href)});\n`);
      const p = spawnSync(process.execPath, [runner], { encoding: "utf8", windowsHide: true, timeout: 60_000 });
      assert.match(p.stdout, /"results"/, `${installer.pathname}: the link report was lost: ${p.stderr.slice(0, 200)}`);
      const out = JSON.parse(p.stdout);
      assert.equal(out.results[0].target, "custom"); assert.equal(out.update_readiness.status, "unavailable"); assert.match(out.update_readiness.error, /uv_cwd/);
    }
    assert.deepEqual(fs.readdirSync(parent), [], "dry run links nothing");
  });
  await test("windows_absolute_exe_path_with_percent_sequence_is_not_expanded_by_the_shell", () => {
    // Gate-3 [61]: %VAR% inside quotes is still expanded by cmd.exe, so an absolute
    // .exe (the only absolute form cliBinary returns on Windows) is started directly.
    if (process.platform !== "win32") return;
    const dir = path.join(checkFixture, "pct %OS% dir"); fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, "probe.exe"); fs.copyFileSync(process.execPath, probe); // harmless stand-in executable
    const r = captureExec(probe, ["--version"]);
    assert.equal(r.code, 0, `literal percent path must launch: ${r.stderr}`); assert.match(r.stdout, /^v\d+\./);
  });
  // Gate-3 review of 1.17.0: cliBinary named the installer's location without checking it, and an
  // absolute command was started as given. Both now take only a real path outside the working directory
  // (a reviewed project, for --check-all) and the clone.
  await test("cli_binary_and_capture_exec_take_an_absolute_path_only_outside_the_project", () => {
    // The canonical spelling: on hosted Windows runners the temp folder is an 8.3 short path (CI run 36667179658),
    // which fs.realpathSync keeps and the native call, like cliBinary, expands.
    const canonical = (p) => (process.platform === "win32" ? fs.realpathSync.native(p) : fs.realpathSync(p));
    const base = canonical(fs.mkdtempSync(path.join(checkFixture, "abs-"))), project = path.join(base, "project"), store = path.join(base, "store");
    const exe = process.platform === "win32" ? "grok.exe" : "grok";
    fs.mkdirSync(path.join(project, "bin"), { recursive: true }); fs.mkdirSync(store);
    fs.copyFileSync(process.execPath, path.join(project, "bin", exe)); fs.copyFileSync(process.execPath, path.join(store, exe));
    for (const f of [path.join(project, "bin", exe), path.join(store, exe)]) fs.chmodSync(f, 0o755);
    const home = (name, target) => { const h = path.join(base, name); fs.mkdirSync(path.join(h, ".grok"), { recursive: true }); fs.symlinkSync(target, path.join(h, ".grok", "bin"), "junction"); return h; };
    const outsideHome = home("home-out", store), linkedHome = home("home-in", path.join(project, "bin"));
    assert.equal(cliBinary("grok", { home: outsideHome, cwd: project }), canonical(path.join(store, exe)), "the checked real path, not the link");
    assert.equal(cliBinary("grok", { home: linkedHome, cwd: project }), "grok", "a link into the project falls back to the resolver");
    assert.equal(cliBinary("grok", { home: outsideHome, cwd: base, project: store }), "grok", "the clone counts as well as the working directory");
    const inside = captureExec(path.join(project, "bin", exe), ["--version"], { cwd: project });
    assert.equal(inside.code, -1); assert.equal(inside.error?.code, "ENOENT"); assert.equal(inside.stdout, "", "nothing inside the project was started");
    const viaLink = captureExec(path.join(linkedHome, ".grok", "bin", exe), ["--version"], { cwd: project });
    assert.equal(viaLink.error?.code, "ENOENT", "an outside link whose real file is inside the project is refused");
    const outside = captureExec(path.join(outsideHome, ".grok", "bin", exe), ["--version"], { cwd: project });
    assert.equal(outside.code, 0, outside.stderr); assert.match(outside.stdout, /^v\d+\./);
  });
  await test("prerelease_installed_version_is_kept_and_compares_below_its_stable", async () => {
    assert.equal(newer("1.2.3", "1.2.3-beta.1"), true); assert.equal(newer("1.2.3-beta.1", "1.2.3"), false); assert.equal(newer("1.2.3-beta.1", "1.2.3-beta.1"), false);
    assert.equal(newer("1.2.3-beta.2", "1.2.3-beta.1"), true); assert.equal(newer("1.2.3-beta.11", "1.2.3-beta.2"), true); assert.equal(newer("1.2.3-rc.1", "1.2.3-beta.11"), true);
    assert.equal(newer("1.2.3-beta.1.x", "1.2.3-beta.1"), true); assert.equal(newer("1.2.4-alpha", "1.2.3"), true); assert.equal(newer("1.1.0", "1.0.0"), true); assert.equal(newer("1.0.0", "1.1.0"), false);
    const report = await update(["--repo", installed, "--check-all", "--json"], checkDeps({ exec: only("claude", { code: 0, stdout: "2.1.270-beta.1 (Claude Code)\n", stderr: "" }), fetcher: fakeFetcher(), log() {} }));
    const claude = report.clis.find(c => c.cli === "claude");
    assert.equal(claude.installed, "2.1.270-beta.1"); assert.equal(claude.latest, "2.1.270"); assert.equal(claude.update_available, true);
  });
  await test("review_log_falls_back_from_cwd_to_repo_root_and_names_the_file_used", async () => {
    const rootLog = path.join(installed, ".ensemble_reviews", "review-log.jsonl");
    fs.mkdirSync(path.dirname(rootLog)); fs.writeFileSync(rootLog, JSON.stringify({ timestamp: "2026-09-05T00:00:00.000Z", run_id: "rev_root", reviewer_status: { codex: "success" } }) + "\n");
    try {
      const logs = [], fromRoot = await update(["--repo", installed, "--check-all", "--json"], checkDeps({ exec: fakeExec(), fetcher: fakeFetcher(), cwd: checkFixture, log: s => logs.push(s) }));
      const same = (a, b) => { try { return fs.realpathSync.native(a) === fs.realpathSync.native(b); } catch { return a === b; } };
      assert.equal(fromRoot.reviews.present, true, JSON.stringify(fromRoot.reviews));
      assert(same(fromRoot.reviews.file, rootLog), `file read=${fromRoot.reviews.file} expected=${rootLog} searched=${JSON.stringify(fromRoot.reviews.searched)}`);
      assert.equal(fromRoot.reviews.runs, 1, JSON.stringify(fromRoot.reviews));
      assert.deepEqual(fromRoot.clis.find(c => c.cli === "codex").last_successful_review, { timestamp: "2026-09-05T00:00:00.000Z", run_id: "rev_root" });
      const table = []; await update(["--repo", installed, "--check-all"], checkDeps({ exec: fakeExec(), fetcher: fakeFetcher(), cwd: checkFixture, log: s => table.push(s) }));
      const rootReal = (() => { try { return fs.realpathSync.native(rootLog); } catch { return rootLog; } })();
      assert(table.join("\n").includes(rootLog) || table.join("\n").includes(rootReal), `the table names the file actually read: expected ${rootLog} or ${rootReal}`);
      const fromCwd = await update(["--repo", installed, "--check-all", "--json"], checkDeps({ exec: fakeExec(), fetcher: fakeFetcher(), log() {} }));
      assert(same(fromCwd.reviews.file, path.join(project, ".ensemble_reviews", "review-log.jsonl")), `cwd wins when both exist: read=${fromCwd.reviews.file} searched=${JSON.stringify(fromCwd.reviews.searched)}`);
      assert.equal(fromCwd.reviews.runs, 3, JSON.stringify(fromCwd.reviews));
    } finally { fs.rmSync(path.join(installed, ".ensemble_reviews"), { recursive: true, force: true }); }
  });
  await test("failed_version_probe_sets_row_error", async () => {
    const timedOut = await update(["--repo", installed, "--check-all", "--json"], checkDeps({ exec: only("copilot", { code: -1, stdout: "", stderr: "", error: { code: "ETIMEDOUT", message: "spawnSync copilot ETIMEDOUT" } }), fetcher: fakeFetcher(), log() {} }));
    const copilot = timedOut.clis.find(c => c.cli === "copilot");
    assert.equal(copilot.installed, "unknown"); assert.match(copilot.error || "", /ETIMEDOUT/); assert.equal(copilot.update_available, null);
    const crashed = await update(["--repo", installed, "--check-all", "--json"], checkDeps({ exec: only("codex", { code: 3, stdout: "", stderr: "codex: config parse failure\n", error: null }), fetcher: fakeFetcher(), log() {} }));
    const codex = crashed.clis.find(c => c.cli === "codex");
    assert.equal(codex.installed, "unknown"); assert.match(codex.error || "", /exited 3/); assert.match(codex.error || "", /config parse failure/);
    const unreachable = await update(["--repo", installed, "--check-all", "--json"], checkDeps({ exec: only("codex", { code: 3, stdout: "", stderr: "boom", error: null }), fetcher: async () => ({ ok: false, status: 503, text: async () => "" }), log() {} }));
    assert.match(unreachable.clis.find(c => c.cli === "codex").error, /exited 3.*HTTP 503/s, "probe and registry failures are both kept");
  });
  await test("pending_recovery_uses_the_same_regular_file_check_as_rollback", async () => {
    const journal = path.join(stateDir(installed), "transaction.json");
    fs.mkdirSync(journal);
    try { await assert.rejects(update(["--repo", installed, "--check-all", "--json"], checkDeps({ exec: fakeExec(), fetcher: fakeFetcher(), log() {} })), /Unsafe local state file/); }
    finally { fs.rmdirSync(journal); }
  });
  // 1.17 A1 follow-up (29 September 2026): off Windows resolveTool handed back the bare name, so
  // spawnSync searched the child's PATH and an entry inside the skills clone (or the working directory,
  // which --check-all is run from: a reviewed project) could supply git, gitsign or a CLI. The updater
  // keeps its own copy of the rule (it imports nothing from MOMM); the clone root counts as the project.
  {
    const posixDouble = (files, links = {}) => {
      const real = p => { let s = String(p); for (const [from, to] of Object.entries(links)) if (s === from || s.startsWith(from + "/")) s = to + s.slice(from.length); return s; };
      return { statSync: p => { const m = files[real(p)]; if (m === undefined) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); return { isFile: () => m !== "dir", mode: m === "dir" ? 0o40755 : m }; }, realpathSync: Object.assign(real, { native: real }) };
    };
    const base = { "/clone": "dir", "/clone/bin": "dir", "/work": "dir", "/work/bin": "dir", "/usr/bin": "dir", "/noexec": "dir", "/clone/bin/git": 0o100755, "/work/bin/git": 0o100755, "/clone/planted": 0o100755, "/noexec/git": 0o100644, "/usr/bin/git": 0o100755, "/outside": "dir" };
    const at = (PATH, files = base, links = {}, command = "git") => resolveTool(command, "/work", { env: { PATH }, platform: "linux", fs: posixDouble(files, links), project: "/clone" });
    await test("posix_resolve_tool_refuses_the_clone_and_the_working_directory", () => {
      assert.equal(at("/clone/bin:/work/bin:/usr/bin"), "/usr/bin/git");
      assert.throws(() => at("/clone/bin:/work/bin"), e => e.code === "ENOENT" && /git was not found on an absolute PATH entry outside/.test(e.message));
    });
    await test("posix_resolve_tool_skips_relative_empty_non_executable_and_linked_entries", () => {
      const links = { "/alias": "/clone/bin", "/outside/git": "/clone/planted" };
      assert.equal(at("::.:bin:/alias:/outside:/noexec:/usr/bin", base, links), "/usr/bin/git");
      assert.throws(() => at("::.:bin:/alias:/outside:/noexec", base, links), e => e.code === "ENOENT");
    });
    await test("posix_resolve_tool_refuses_a_relative_path_with_a_separator", () => {
      for (const name of ["./git", "bin/git"]) assert.throws(() => at("/usr/bin", base, {}, name), e => e.code === "ENOENT" && /relative path/.test(e.message), name);
      assert.equal(at("/usr/bin", base, {}, "/opt/tools/gitsign"), "/opt/tools/gitsign", "an absolute path the updater named itself is used as given");
    });
    if (process.platform !== "win32") {
      await test("posix_capture_exec_never_runs_a_launcher_from_an_in_project_path_entry", () => {
        const dir = path.join(checkFixture, "posix-planted"), project = path.join(dir, "project"), trusted = path.join(dir, "trusted"), sentinel = path.join(dir, "SENTINEL");
        fs.mkdirSync(path.join(project, "bin"), { recursive: true }); fs.mkdirSync(trusted, { recursive: true });
        fs.writeFileSync(path.join(project, "bin", "mommprobe"), `#!/bin/sh\necho planted > ${JSON.stringify(sentinel)}\necho planted 6.6.6\n`, { mode: 0o755 });
        fs.writeFileSync(path.join(trusted, "mommprobe"), "#!/bin/sh\necho trusted 1.2.3\n", { mode: 0o755 });
        const ok = captureExec("mommprobe", ["--version"], { cwd: project, env: { PATH: `${path.join(project, "bin")}:${trusted}` } });
        assert.equal(ok.code, 0, ok.stderr); assert.match(ok.stdout, /trusted 1\.2\.3/);
        const refused = captureExec("mommprobe", ["--version"], { cwd: project, env: { PATH: path.join(project, "bin") } });
        assert.equal(refused.error?.code, "ENOENT"); assert.equal(fs.existsSync(sentinel), false, "the planted launcher ran");
      });
    }
  }
  // ---- 1.17.3 (field report, 6 October 2026): a harness command that answers slowly ----
  // Installing 1.17.2 stopped with "Harness replay did not verify momm for gemini". The installers decided
  // whether a harness exists by running `<command> --version` with a five-second limit and read any failure,
  // a timeout included, as "not installed"; the Gemini CLI, installed and on PATH, took between 5.5 and 7.7 seconds.
  // Every harness command below is a stand-in written into a temporary folder that is the only PATH entry
  // its child is given (or the first, before a folder that holds Git alone). No provider CLI is started.
  {
    const slow = path.join(fixture, "slow-harness"); fs.mkdirSync(slow);
    const win = process.platform === "win32";
    // Real paths: a hosted Windows temp folder is an 8.3 short path, and /var is /private/var on macOS.
    const canonical = p => (win ? fs.realpathSync.native(p) : fs.realpathSync(p));
    // A launcher (.cmd on Windows, an executable script elsewhere) that starts this Node on a small program.
    // versionAfter: milliseconds before `--version` prints; null means it never answers. "Never" is a
    // stand-in that ends by itself once the process that started it is gone (after a timeout on Windows only
    // the cmd.exe above it is stopped), and after two minutes whatever happens.
    const fakeHarness = (dir, name, { versionAfter = 0, versionExit = 0, link = "ok" } = {}) => {
      fs.mkdirSync(dir, { recursive: true });
      const program = path.join(dir, `${name}-fake.cjs`), calls = path.join(dir, `${name}-calls.jsonl`), launcher = path.join(dir, win ? `${name}.cmd` : name);
      fs.writeFileSync(program, [
        'const fs = require("node:fs"), args = process.argv.slice(2);',
        `fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + "\\n");`,
        'const never = () => { setInterval(() => { try { process.kill(process.ppid, 0); } catch (error) { if (error.code === "ESRCH") process.exit(9); } }, 200); setTimeout(() => process.exit(9), 120000); };',
        `const versionAfter = ${JSON.stringify(versionAfter)}, versionExit = ${JSON.stringify(versionExit)}, link = ${JSON.stringify(link)};`,
        // Like the Gemini CLI, the link command makes the link itself, in the home its process was given.
        'const linked = () => { const os = require("node:os"), path = require("node:path"), parent = path.join(os.homedir(), ".gemini", "skills"); fs.mkdirSync(parent, { recursive: true }); try { fs.symlinkSync(args[2], path.join(parent, path.basename(args[2])), process.platform === "win32" ? "junction" : "dir"); } catch (error) { if (error.code !== "EEXIST") throw error; } process.stdout.write("fake link made\\n"); };',
        'if (args[0] === "--version") { if (versionAfter === null) never(); else setTimeout(() => { if (versionExit) process.exit(versionExit); process.stdout.write("fake harness 9.9.9\\n"); }, versionAfter); }',
        'else if (args[0] === "skills" && args[1] === "link") { if (link === "never") never(); else linked(); }',
        'else process.exit(2);',
      ].join("\n") + "\n");
      fs.writeFileSync(launcher, win ? `@echo off\r\n"${process.execPath}" "${program}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${program}" "$@"\n`);
      fs.chmodSync(launcher, 0o755);
      return { launcher, calls: () => { try { return fs.readFileSync(calls, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line)); } catch { return []; } } };
    };
    // An installed-from-an-archive tree: the files both installers need, in a folder that is not a Git clone,
    // so nothing here writes a receipt.
    const INSTALLER_FILES = [...reviewerInstallerFiles, "install.mjs", "momm/scripts/install.mjs", "momm/scripts/installations.mjs", "momm/scripts/update.mjs", "momm/scripts/bootstrap.mjs"];
    const skillFiles = (root, version) => { write(root, "momm/SKILL.md", "# Fixture skill\n"); write(root, "momm/scripts/multi-review.mjs", `const MOMM_VERSION = '${version}'; console.log('fixture dispatcher');\n`); write(root, "versions.json", JSON.stringify({ momm: version })); };
    const tree = (root, siblings = []) => { for (const file of INSTALLER_FILES) write(root, file, fs.readFileSync(path.join(source, file))); skillFiles(root, "1.0.0"); for (const name of siblings) write(root, `${name}/SKILL.md`, "A sibling skill\n"); return root; };
    const INSTALLERS = [["skill", "momm/scripts/install.mjs", []], ["root", "install.mjs", ["--skills", "momm"]]];
    // The child's environment: this process's, with the given PATH in place of this machine's, a home of its
    // own, and the production time limit unless a test names one (MOMM_HARNESS_TIMEOUT_MS, milliseconds).
    // Windows reads a variable in any case, so every spelling of the two is removed (gate review of 1.17.3).
    const childEnv = (entries, home, limit) => {
      const env = { ...process.env };
      for (const key of Object.keys(env)) if (["PATH", "MOMM_HARNESS_TIMEOUT_MS"].includes(key.toUpperCase())) delete env[key];
      for (const key of HOME_KEYS) env[key] = home;
      env.PATH = entries.join(path.delimiter);
      if (limit) env.MOMM_HARNESS_TIMEOUT_MS = String(limit);
      return env;
    };
    const launch = (script, args, { cwd, env }) => new Promise(resolve => {
      const started = Date.now(), child = spawn(process.execPath, [script, ...args], { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "";
      child.stdout.on("data", chunk => { stdout += chunk; }); child.stderr.on("data", chunk => { stderr += chunk; });
      const timer = setTimeout(() => child.kill("SIGKILL"), 150_000); // far beyond anything expected below: a hung installer fails its test instead of hanging the suite
      const done = status => { clearTimeout(timer); resolve({ status, stdout, stderr, ms: Date.now() - started }); };
      child.on("error", error => { stderr += String(error); done(null); }); child.on("close", done);
    });
    const report = (result, what) => { let output; try { output = JSON.parse(result.stdout); } catch { assert.fail(`${what}: no JSON report (exit ${result.status}): ${result.stderr.slice(0, 300)}`); } return output; };
    const rowsOf = output => output.results.flatMap(r => (r.links ? r.links.map(l => ({ ...l, target: r.target, command: r.command })) : [r]));
    const linkedAt = (home, root, harness = "claude") => canonical(path.join(home, `.${harness}`, "skills", "momm")) === canonical(path.join(root, "momm"));
    // Every installer run has a stand-in, a call log and a home of its own (gate review of 1.17.3: with one
    // folder for both installers, a link command run by one of them counted for the other). `stand` is the
    // stand-in's behaviour; without it the only PATH entry is an empty folder and the command is absent.
    const each = async (dir, root, targets, { stand, limit } = {}) => Promise.all(INSTALLERS.flatMap(([label, script, extra]) => targets.map(async target => {
      const home = path.join(dir, `home-${label}-${target}`), bin = path.join(dir, `bin-${label}-${target}`); fs.mkdirSync(home); fs.mkdirSync(bin);
      const fake = stand ? fakeHarness(bin, target, stand) : null;
      const result = await launch(path.join(root, script), [...extra, "--links-only", "--target", target], { cwd: root, env: childEnv([bin], home, limit) });
      return { what: `${label} installer, ${target}`, target, home, fake, result, said: result.stdout + result.stderr };
    })));
    const asked = (fake, ...words) => fake.calls().filter(call => words.every((word, index) => call[index] === word));
    await test("harness_command_that_answers_after_seven_seconds_is_linked_and_never_called_not_installed", async () => {
      const dir = path.join(slow, "seven"), root = tree(path.join(dir, "tree"));
      // No limit is named: this is the production default, with a command slower than the old five seconds.
      for (const { what, target, home, fake, result, said } of await each(dir, root, ["claude", "gemini"], { stand: { versionAfter: 7_000 } })) {
        assert.doesNotMatch(said, /not installed/i, `${what}: a command that is on PATH was called not installed`);
        const output = report(result, what), rows = rowsOf(output);
        assert.deepEqual(rows.map(r => r.status), ["linked"], `${what}: ${JSON.stringify(rows)}`);
        assert.equal(rows[0].command?.state, "present", `${what}: ${JSON.stringify(rows[0].command)}`);
        assert.equal(canonical(rows[0].command.path), canonical(fake.launcher), `${what}: the command is named by the path it was found at`);
        assert.equal(output.exit_reason, undefined, `${what}: no link was refused`);
        assert(result.ms >= 6_500, `${what}: the stand-in did take about seven seconds (${result.ms} ms)`);
        if (target === "gemini") assert.deepEqual(asked(fake, "skills", "link").map(call => canonical(call[2])), [canonical(path.join(root, "momm"))], `${what}: gemini's own link command was not run once for the skill`);
        assert(linkedAt(home, root, target), `${what}: the discovery link was not made`);
        assert.equal(result.status, 0, result.stderr.slice(0, 300));
      }
    });
    await test("harness_command_that_never_answers_is_reported_as_found_but_silent_in_bounded_time", async () => {
      const dir = path.join(slow, "never"), root = tree(path.join(dir, "tree"));
      for (const { what, target, home, fake, result, said } of await each(dir, root, ["claude", "gemini"], { stand: { versionAfter: null }, limit: 1_500 })) {
        assert.doesNotMatch(said, /not installed/i, `${what}: a command that is on PATH was called not installed`);
        const rows = rowsOf(report(result, what));
        // Found on PATH is installed: the link is made, and the row and stderr say plainly that it did not answer.
        assert.deepEqual(rows.map(r => r.status), ["linked"], `${what}: ${JSON.stringify(rows)}`);
        assert.equal(rows[0].command?.state, "unresponsive", `${what}: ${JSON.stringify(rows[0].command)}`);
        assert.equal(canonical(rows[0].command.path), canonical(fake.launcher));
        assert.match(rows[0].command.detail, new RegExp(`^${target} command found at .+ but \`${target} --version\` did not answer within 1\\.5 s$`));
        assert.match(result.stderr, new RegExp(`${target} --version\` did not answer within 1\\.5 s`), `${what}: stderr says so as well`);
        assert(result.ms >= 1_400 && result.ms < 60_000, `${what}: bounded by its own limit, not by the command (${result.ms} ms)`);
        assert.equal(asked(fake, "--version").length, 1, `${what}: the version was asked once, with no retry`);
        assert(linkedAt(home, root, target), `${what}: the discovery link was not made`);
        // What the updater reads from this report: the command stays on every row, whichever installer wrote
        // it (the repository installer names it once, on the target), because its note is printed from that.
        assert.deepEqual(updater.replayResult({ status: result.status, stdout: result.stdout }).map(r => [r.status, r.command?.state]), [["linked", "unresponsive"]], `${what}: the updater lost what the installer said about the command`);
      }
    });
    await test("gemini_that_does_not_answer_its_link_command_is_named_and_not_started_again", async () => {
      const dir = path.join(slow, "link-never"), root = tree(path.join(dir, "tree"), ["sibling"]), started = Date.now();
      const runs = await Promise.all([["skill", "momm/scripts/install.mjs", []], ["root", "install.mjs", ["--skills", "momm,sibling"]]].map(async ([label, script, extra]) => {
        const bin = path.join(dir, `bin-${label}`), home = path.join(dir, `home-${label}`), fake = fakeHarness(bin, "gemini", { versionAfter: null, link: "never" }); fs.mkdirSync(home);
        return { label, fake, home, result: await launch(path.join(root, script), [...extra, "--links-only", "--target", "gemini"], { cwd: root, env: childEnv([bin], home, 1_500) }) };
      }));
      for (const { label, fake, home, result } of runs) {
        assert.doesNotMatch(result.stdout + result.stderr, /not installed/i, `${label}: a command that is on PATH was called not installed`);
        const output = report(result, label), rows = rowsOf(output);
        assert.deepEqual(rows.map(r => r.status), label === "root" ? ["error", "error"] : ["error"], `${label}: ${JSON.stringify(rows)}`);
        assert.match(rows[0].detail, /^gemini command found at .+ but `gemini skills link` did not answer within 1\.5 s$/);
        if (label === "root") assert.match(rows[1].detail, /^not attempted: gemini command found at .+ did not answer within 1\.5 s$/);
        assert.equal(fake.calls().filter(call => call[0] === "skills").length, 1, `${label}: a command that stopped answering was started again`);
        assert.equal(result.status, 1); assert.match(output.exit_reason, /failed/);
        // gemini is linked by its own command only: nothing was linked, nothing says that anything was, and
        // the updater stops on this report with the installer's reason (gate review of 1.17.3).
        assert.deepEqual(fs.readdirSync(home), [], `${label}: something was created although gemini's link command did not answer`);
        assert.doesNotMatch(result.stdout + result.stderr, /"linked"|link was made|is linked/, `${label}: a link is claimed that was not made`);
        assert.throws(() => updater.replayResult({ status: result.status, stdout: result.stdout }), /^Error: Installer replay failed; inventory is not its sole failure: the installer reported error (for momm )?on gemini: gemini command found at .+ but `gemini skills link` did not answer within 1\.5 s/, `${label}: the updater does not stop on this report with its reason`);
      }
      assert(Date.now() - started < 60_000, "two limits and no more, however many skills remain");
    });
    await test("absent_harness_command_is_skipped_with_no_discovery_path_created", async () => {
      const dir = path.join(slow, "absent"), root = tree(path.join(dir, "tree"));
      for (const { what, target, home, result, said } of await each(dir, root, ["claude", "gemini", "antigravity"])) {
        const output = report(result, what), rows = rowsOf(output), name = target === "antigravity" ? "agy" : target;
        assert.deepEqual(rows.map(r => r.status), ["skipped"], `${what}: ${JSON.stringify(rows)}`);
        assert.equal(rows[0].detail, `${name} command not found on PATH; discovery path not modified`, `${what}: ${rows[0].detail}`);
        assert.equal(rows[0].command?.state, "absent", `${what}: ${JSON.stringify(rows[0].command)}`);
        assert.deepEqual(fs.readdirSync(home), [], `${what}: something was created for a harness that is absent`);
        assert.equal(output.exit_reason, undefined); assert.doesNotMatch(said, /did not answer/);
        assert(result.ms < 30_000, `${what}: nothing is started for an absent command (${result.ms} ms)`);
      }
    });
    await test("harness_command_whose_version_check_fails_is_not_linked_and_says_what_failed", async () => {
      const dir = path.join(slow, "failed"), root = tree(path.join(dir, "tree"));
      for (const { what, home, fake, result, said } of await each(dir, root, ["claude"], { stand: { versionExit: 3 } })) {
        assert.doesNotMatch(said, /not installed/i, `${what}: a command that is on PATH was called not installed`);
        const rows = rowsOf(report(result, what));
        assert.deepEqual(rows.map(r => r.status), ["skipped"], `${what}: ${JSON.stringify(rows)}`);
        assert.match(rows[0].detail, /^claude command found at .+ but `claude --version` failed \(exit 3\); discovery path not modified$/);
        assert.equal(rows[0].command?.state, "failed"); assert.equal(canonical(rows[0].command.path), canonical(fake.launcher));
        assert.deepEqual(fs.readdirSync(home), [], `${what}: a discovery path was created for a command that reports a failure`);
      }
    });
    await test("harness_launcher_lookup_takes_a_path_entry_outside_the_clone_and_nothing_else", () => {
      assert.equal(typeof updater.harnessLauncher, "function", "update.mjs must export harnessLauncher");
      const dir = path.join(slow, "lookup"), bin = path.join(dir, "bin"), fake = fakeHarness(bin, "mommharness");
      const at = (PATH, project = path.join(dir, "clone")) => updater.harnessLauncher("mommharness", { env: { PATH }, project });
      fs.mkdirSync(path.join(dir, "clone"));
      assert.equal(canonical(at(bin)), canonical(fake.launcher), "found on an absolute PATH entry, by its real path");
      assert.equal(at([path.join(dir, "no-such-folder"), bin].join(path.delimiter)) !== null, true, "an entry that does not exist is passed over");
      assert.equal(at(path.join(dir, "empty")), null, "not on PATH: absent");
      // A relative or empty entry names a folder under the working directory, so this process works from where
      // such an entry would find the stand-in: its own folder for "." and "", the folder above it for "bin"
      // (gate review of 1.17.3: with the stand-in nowhere under the working directory, a lookup that did
      // search these entries returned null as well).
      const from = process.cwd();
      try {
        for (const [folder, relative] of [[bin, "."], [bin, ""], [dir, "bin"]]) {
          process.chdir(folder);
          assert.equal(fs.existsSync(path.resolve(relative, path.basename(fake.launcher))), true, `the stand-in is where the entry ${JSON.stringify(relative)} points`);
          assert.equal(at(relative), null, `a relative or empty PATH entry is never searched (${JSON.stringify(relative)})`);
          assert.equal(canonical(at([relative, bin].join(path.delimiter))), canonical(fake.launcher), "the absolute entry after it is still used");
        }
      } finally { process.chdir(from); }
      assert.equal(at(bin, dir), null, "a PATH entry inside the clone supplies nothing");
      assert.equal(at(bin, bin), null);
      assert.equal(updater.harnessLauncher("no-such-mommharness", { env: { PATH: bin } }), null);
      // The npm shim counts for a harness only: Git and gitsign are still resolved as executables.
      if (win) assert.throws(() => resolveTool("mommharness", path.join(dir, "clone"), { env: { PATH: bin } }), e => e.code === "ENOENT", "a .cmd shim is not a tool the updater starts");
    });
    await test("harness_command_is_found_when_the_installer_is_started_from_the_folder_above_its_path_entry", async () => {
      // A home folder holds the user's own PATH entries (~/.local/bin, the npm prefix): starting the installer
      // there must not hide them. Only the clone is a folder no harness command may come from.
      const dir = path.join(slow, "from-home"), bin = path.join(dir, "home-folder", "bin"), root = tree(path.join(dir, "tree"));
      fakeHarness(bin, "claude");
      for (const [label, script, extra] of INSTALLERS) {
        const result = await launch(path.join(root, script), [...extra, "--links-only", "--target", "claude", "--dry-run"], { cwd: path.dirname(bin), env: childEnv([bin], path.dirname(bin)) });
        assert.deepEqual(rowsOf(report(result, label)).map(r => [r.status, r.command?.state]), [["would_link", "present"]], `${label}: ${result.stdout.slice(0, 300)}`);
      }
    });
    await test("harness_time_limit_default_is_thirty_seconds_in_both_installers_and_fits_the_replay_budget", () => {
      const block = file => { const text = fs.readFileSync(path.join(source, file), "utf8").replace(/\r\n/g, "\n"), from = text.indexOf("// Harness command detection"), to = text.indexOf("function sameTarget("); assert(from >= 0 && to > from, `${file}: the harness command block was not found`); return text.slice(from, to).trim(); };
      assert.equal(block("install.mjs"), block("momm/scripts/install.mjs"), "both installers decide with the same code");
      const limit = /^const HARNESS_TIMEOUT_MS = (\d[\d_]*);$/m.exec(block("install.mjs")), cap = /Math\.min\((\d[\d_]*), Number\(process\.env\.MOMM_HARNESS_TIMEOUT_MS\)\)/.exec(block("install.mjs"));
      assert(limit && cap, "the limit and the cap on its override are plain constants");
      const number = text => Number(text.replaceAll("_", ""));
      assert.equal(number(limit[1]), 30_000, "the production limit");
      // At most two limits pass before a harness that answers nothing is given up (its version, then one link
      // command). The two callers that stop the installer are held to that with thirty seconds over for the
      // rest of its work: the updater's replay of one scope and onboarding's link. Each limit is read from its
      // own call (gate review of 1.17.3: the first spawn written that way was taken for the replay, one
      // millisecond over was enough, and onboarding stopped the installer after 45 seconds).
      const read = file => fs.readFileSync(path.join(source, file), "utf8"), REPLAY = "spawnSync(process.execPath, args, {";
      const replay = read("momm/scripts/update.mjs").split(REPLAY), onboarding = /runNode\(installer, \[[^\]]*\], (\d[\d_]*)\)/.exec(read("momm/scripts/onboard.mjs"));
      assert.equal(replay.length, 2, "the updater starts the installer in one place");
      const budget = /^[^}]*\btimeout:\s*(\d[\d_]*)/.exec(replay[1]);
      assert(budget, "the updater's replay limit was not found"); assert(onboarding, "onboarding's limit for the installer was not found");
      for (const [who, found] of [["the updater's replay", budget[1]], ["onboarding's link", onboarding[1]]]) assert(number(found) >= 2 * number(cap[1]) + 30_000, `${who} allows ${found} ms: less than two of the largest limits and thirty seconds for the rest`);
      for (const file of ["install.mjs", "momm/scripts/install.mjs"]) assert.doesNotMatch(fs.readFileSync(path.join(source, file), "utf8"), /command not installed/, `${file}: "not installed" is not a conclusion the installers can draw from a command that failed to answer`);
    });
    // ---- the updater: a slow harness completes; an absent one still stops, and says why ----
    // A PATH that holds Git and no harness command. On Windows: the folders of the Git installation, its cmd
    // launcher first (git.exe under mingw64 does not run without its neighbours). Elsewhere Git's own folder
    // can hold any other command, so Git is offered through a folder that holds a link to it alone.
    const gitFolders = (() => {
      const found = resolveTool("git", fixture);
      if (!win) { const only = path.join(slow, "git-only"); fs.mkdirSync(only); fs.symlinkSync(found, path.join(only, "git")); return [only]; }
      const installation = path.resolve(git(fixture, "--exec-path"), "../../.."), folders = ["cmd", "mingw64\\bin", "usr\\bin"].map(part => path.join(installation, part)).filter(dir => fs.existsSync(dir));
      return fs.existsSync(path.join(installation, "cmd", "git.exe")) ? folders : [path.dirname(found)];
    })();
    const withEnv = async (changes, run) => {
      const saved = Object.fromEntries(Object.keys(changes).map(key => [key, process.env[key]]));
      const put = values => { for (const [key, value] of Object.entries(values)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } };
      put(changes); try { return await run(); } finally { put(saved); }
    };
    // A clone installed for one harness at 1.0.0, with 1.1.0 published: what update --apply meets.
    // installer: the skill's own unless the repository installer is named (it reports a target through `links`).
    const harnessClone = async (name, harness, [, script, extra] = INSTALLERS[0]) => {
      const base = path.join(slow, name), origin = path.join(base, "remote"), clone = path.join(base, "installed"), home = path.join(base, "home"), bin = path.join(base, "bin");
      fs.mkdirSync(origin, { recursive: true }); fs.mkdirSync(home); git(origin, "init");
      for (const file of INSTALLER_FILES) write(origin, file, fs.readFileSync(path.join(source, file)));
      skillFiles(origin, "1.0.0"); const one = commit(origin, "fixture one");
      git(base, "clone", origin, clone);
      fakeHarness(bin, harness);
      const installed = await launch(path.join(clone, script), [...extra, "--links-only", "--target", harness], { cwd: clone, env: childEnv([bin, ...gitFolders], home) });
      assert.equal(installed.status, 0, `fixture installation failed: ${installed.stderr.slice(0, 300)}`);
      assert.deepEqual(readLock(clone).targets, [harness], "the receipt lists the harness");
      skillFiles(origin, "1.1.0"); const two = commit(origin, "fixture two");
      unsignedTag(origin, "momm-1.1.0");
      const release = { version: "1.1.0", tag: "momm-1.1.0", sha256: treeHash(origin, "HEAD"), hash_covers: "git-tree-blobs-excluding-versions/1", changes: ["fixture release"] }, logs = [];
      // update() and the installer it replays read this process's environment: the stand-in first, then Git alone.
      // No limit is named unless a test sets one on the fixture: the production default applies.
      const self = { clone, home, bin, one, two, logs, limit: undefined, journal: () => fs.existsSync(path.join(stateDir(clone), "transaction.json")) };
      self.updating = (...args) => withEnv({ PATH: [bin, ...gitFolders].join(path.delimiter), MOMM_HARNESS_TIMEOUT_MS: self.limit, ...Object.fromEntries(HOME_KEYS.map(key => [key, home])) },
        () => update(["--repo", clone, ...args], { remote: origin, manifest: async () => ({ momm: "1.1.0", momm_releases: [release] }), log: s => logs.push(s), verifySignature() {} }));
      return self;
    };
    // Gate review of 1.17.3: two properties of the fixtures themselves, which depended on the machine.
    await test("fixture_tag_is_made_without_starting_the_signing_program_git_is_configured_with", () => {
      // A repository whose own configuration signs every tag, with this Node as the signing program: it
      // refuses the options Git passes, so a tag Git tries to sign is not made. No real signing program is named.
      const repo = path.join(slow, "tag-signing"); fs.mkdirSync(repo); git(repo, "init"); write(repo, "file.txt", "fixture\n"); commit(repo, "fixture");
      for (const [key, value] of [["tag.gpgSign", "true"], ["gpg.format", "openpgp"], ["gpg.program", process.execPath]]) git(repo, "config", key, value);
      assert.throws(() => git(repo, "-c", "user.name=MOMM test", "-c", "user.email=momm-test@example.invalid", "tag", "-a", "control", "-m", "control"), "control: with this configuration an annotated tag is signed unless the command says otherwise");
      unsignedTag(repo, "momm-9.9.9");
      assert.equal(git(repo, "tag", "-l"), "momm-9.9.9", "the control tag was not made; the fixture tag was"); assert.doesNotMatch(git(repo, "cat-file", "-p", "momm-9.9.9"), /-----BEGIN/, "the fixture tag carries no signature");
    });
    await test("child_environment_has_one_time_limit_and_one_path_whatever_case_this_machine_spells_them_in", () => withEnv({ momm_harness_timeout_ms: "5000" }, () => {
      const spelled = (env, name) => Object.keys(env).filter(key => key.toUpperCase() === name);
      assert.deepEqual(spelled(childEnv([slow], slow), "MOMM_HARNESS_TIMEOUT_MS"), [], "no limit is named: the child runs with the production default");
      const named = childEnv([slow], slow, 1_500);
      assert.deepEqual(spelled(named, "MOMM_HARNESS_TIMEOUT_MS"), ["MOMM_HARNESS_TIMEOUT_MS"]); assert.equal(named.MOMM_HARNESS_TIMEOUT_MS, "1500");
      assert.deepEqual(spelled(named, "PATH"), ["PATH"]); assert.equal(named.PATH, slow);
    }));
    await test("update_completes_when_a_harness_in_the_receipt_answers_after_seven_seconds", async () => {
      const f = await harnessClone("update-slow", "claude"), started = Date.now();
      fakeHarness(f.bin, "claude", { versionAfter: 7_000 });
      await f.updating("--apply", "--yes", "--accept-protocol");
      const lock = readLock(f.clone);
      assert.equal(git(f.clone, "rev-parse", "HEAD"), f.two); assert.equal(lock.current.version, "1.1.0"); assert.equal(lock.current.verified, true);
      assert.deepEqual(lock.targets, ["claude"]); assert.equal(f.journal(), false, "no transaction is left behind");
      assert(linkedAt(f.home, f.clone), "the harness still loads the updated clone");
      assert(Date.now() - started >= 6_500, "the stand-in did take about seven seconds");
      assert(f.logs.some(s => /Signed checkout verified at 1\.1\.0/.test(s)));
      assert(!f.logs.some(s => /did not answer/.test(s)), "a command that answered, however slowly, is not reported as silent");
    });
    await test("update_completes_and_says_so_when_a_harness_in_the_receipt_does_not_answer_its_version", async () => {
      // Found on PATH is installed: the link is a folder link the updater verifies itself, so the update is
      // complete, and the updater repeats what the installer said about the command.
      const f = await harnessClone("update-silent", "claude");
      fakeHarness(f.bin, "claude", { versionAfter: null }); f.limit = "1500";
      await f.updating("--apply", "--yes", "--accept-protocol");
      const lock = readLock(f.clone);
      assert.equal(git(f.clone, "rev-parse", "HEAD"), f.two); assert.equal(lock.current.version, "1.1.0"); assert.equal(lock.current.verified, true); assert.equal(f.journal(), false);
      assert(linkedAt(f.home, f.clone), "the harness still loads the updated clone");
      assert(f.logs.some(s => /^Note: claude command found at .+ but `claude --version` did not answer within 1\.5 s; it was found on PATH, so its link was made and verified\.$/.test(s)), `the updater did not say that the command was silent: ${f.logs.filter(s => /Note/.test(s)).join(" | ")}`);
    });
    await test("update_names_a_silent_and_then_an_absent_gemini_when_the_repository_installer_recorded_it", async () => {
      // Gate review of 1.17.3: the repository installer reports every target through `links` and names the
      // command once, on the target, and the updater dropped it there, so its note was never printed for a
      // receipt that installer wrote. gemini is linked by its own command; the stand-in answers that one.
      const f = await harnessClone("update-root-gemini", "gemini", INSTALLERS[1]);
      assert.deepEqual(readLock(f.clone).installations, [{ target: "gemini", installer: "install.mjs", skills: ["momm"] }]);
      fakeHarness(f.bin, "gemini", { versionAfter: null }); f.limit = "1500";
      await f.updating("--apply", "--yes", "--accept-protocol");
      assert.equal(git(f.clone, "rev-parse", "HEAD"), f.two); assert.equal(readLock(f.clone).current.version, "1.1.0"); assert.equal(f.journal(), false);
      assert(linkedAt(f.home, f.clone, "gemini"), "the link gemini made still leads to the updated clone");
      const note = /^Note: gemini command found at .+ but `gemini --version` did not answer within 1\.5 s; it was found on PATH, so its link was made and verified\.$/;
      assert.equal(f.logs.filter(s => note.test(s)).length, 1, `the updater did not say, once, that the command was silent: ${f.logs.filter(s => /Note/.test(s)).join(" | ")}`);
      // Absent: the way back stops with the installer's reason (a row without a skill, inside `links`), and
      // finishes once the command is there again.
      for (const name of fs.readdirSync(f.bin)) fs.rmSync(path.join(f.bin, name));
      await assert.rejects(f.updating("--rollback", "--yes"), /^Error: Harness replay did not verify momm for gemini: the installer reported skipped: gemini command not found on PATH; discovery path not modified\./);
      assert.equal(f.journal(), true, "the transaction is kept for recovery");
      fakeHarness(f.bin, "gemini");
      await f.updating("--rollback", "--yes");
      assert(f.logs.some(s => /Rollback verified/.test(s))); assert.equal(git(f.clone, "rev-parse", "HEAD"), f.one); assert.equal(f.journal(), false);
    });
    await test("update_still_stops_and_names_the_cause_when_a_harness_in_the_receipt_is_absent", async () => {
      const f = await harnessClone("update-absent", "claude");
      for (const name of fs.readdirSync(f.bin)) fs.rmSync(path.join(f.bin, name)); // the harness was uninstalled after MOMM was installed for it
      for (const folder of gitFolders) for (const extension of win ? [".exe", ".com", ".cmd", ".bat"] : [""]) assert.equal(fs.existsSync(path.join(folder, `claude${extension}`)), false, "the fixture PATH must not hold a claude");
      const stopped = async (...args) => { let error; try { await f.updating(...args); } catch (e) { error = e; } assert(error, `${args[0]} must stop while a harness in the receipt is absent`); return error.message; };
      const reason = /Harness replay did not verify momm for claude: the installer reported skipped: claude command not found on PATH; discovery path not modified/;
      const applied = await stopped("--apply", "--yes", "--accept-protocol");
      assert.match(applied, new RegExp(`^${reason.source}`), "the stop message gives the installer's reason");
      assert.match(applied, new RegExp(`Automatic recovery incomplete: ${reason.source}`), "and so does the recovery that could not finish");
      assert.match(applied, /Retained recovery: node "[^"]+update\.mjs" --rollback --yes$/, "the retained recovery command is still given");
      assert.equal(readLock(f.clone).current.version, "1.0.0", "no installation is claimed"); assert.equal(f.journal(), true, "the transaction is kept for recovery");
      assert.equal(fs.existsSync(path.join(f.home, ".claude", "skills", "momm")), true, "the link made at installation is left as it was");
      // The retained recovery stops for the same reason while the command is absent, and is safe to run again.
      assert.match(await stopped("--rollback", "--yes"), new RegExp(`^${reason.source}`)); assert.equal(f.journal(), true);
      fakeHarness(f.bin, "claude");
      await f.updating("--rollback", "--yes");
      assert(f.logs.some(s => /Rollback verified/.test(s))); assert.equal(git(f.clone, "rev-parse", "HEAD"), f.one); assert.equal(f.journal(), false);
      assert(linkedAt(f.home, f.clone));
    });
  }
  if (failures) process.exitCode = 1;
  process.stdout.write(JSON.stringify({ passed: failures === 0, tests: results, note: "Positive transaction fixtures inject signature verification; the production unsigned rejection is tested separately. Live trusted-tag verification is a release gate." }, null, 2) + "\n");
} finally {
  for (const [key, value] of Object.entries(originalHome)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  // Windows can briefly hold a just-used child directory (CI run 36353411742, Node 18: ENOTEMPTY after every
  // assertion had passed); retry the removal instead of failing a passed suite on its own cleanup.
  if (path.dirname(fixture) === os.tmpdir() && path.basename(fixture).startsWith("momm-update-tests-")) fs.rmSync(fixture, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
