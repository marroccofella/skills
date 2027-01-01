# 1.4.0 (1 January 2027): the secret scan checks everything a push sends

**Update before your next publish.** Earlier versions could upload a credential while reporting "git history scan clean".

## Holes closed

- **`--allow-paths` no longer hides credentials in history.** The history scan stopped at the first local path it met. With `--allow-paths` that path was waived, and any credential in the same file or a later one was published. Scans now always finish before a verdict.
- **Deleted key files are found in history.** A `server.pem`, `release.p12` or `.env` that was committed and later deleted was skipped. Secret file names are now checked in every outgoing commit.
- **File names with accents or other non-ASCII characters are scanned in history.** They were skipped.
- **Every text file is scanned, whatever its extension.** PowerShell, PHP, Terraform, notebooks, CSV, UTF-16 and UTF-32 files were among those never opened. Binary files are checked for key blocks, provider tokens and this machine's folders.
- **More kinds of credential are recognised:** unquoted `name: value` and `NAME=value` lines, provider tokens under any variable name, passwords in URLs, bearer tokens, backtick strings, encrypted private keys, and passwords containing `$`, `(` or `{`.
- **Commit messages, staged content, tracked `node_modules`, `--desc` and `--title` are scanned.** So is anything a commit hook adds.
- **Names such as `yousef` or `username2` are no longer mistaken for the placeholders `you` and `username`** in a home-folder path. This machine's own home, project and workspace folders are recognised on any drive.
- **Files that cannot be read stop the publish.** They used to produce a warning, or nothing.

## Also fixed

- `--desc --dry-run` published for real, because `--dry-run` was taken as the description. A missing value is now an error.
- A new project can publish with an ignored `.env` in place, and `.env.example` can be published. Its contents are still scanned.
- These are refused before any file is written: a folder inside another repository, a repository of unknown visibility, a failed GitHub lookup, and a new repository when `origin` is already taken.
- An existing licence under another name, or one declared in `package.json`, is no longer joined by an MIT `LICENSE`.
- GitHub Pages is set to the branch that was pushed, not always `main`.
- Scanning is much faster. Each file version is read once, in batches: this collection's 630 commits take about 7 seconds.

## Changed

- `--dry-run` lists the files that would be published, including those myrepo would write.
- The commit e-mail addresses that will become public are shown before publishing, unless they are no-reply addresses.
- Commits no longer carry a fixed `Co-authored-by` line naming an AI model. Use `--co-author "Name <email>"` to add one.
- The publish log records whether `--allow-paths` was used.

## Known limits

- A scan recognises patterns; it is not proof that nothing is secret. An unquoted password made only of letters is not recognised, and archives such as `.zip` are not opened.
- For a repository that already exists on GitHub, history that is already public is not scanned again. If you published with an earlier version, replace any credential that was ever committed.
- After an update to an existing site, "live" means the page answers. It does not prove that the new version has finished deploying.

Tested with 72 cases against throwaway repositories, in `scripts/publish.test.mjs`. Version 1.3.2 fails 53 of them.

# 1.3.2 (4 September 2026)

- Entries that git ignores are skipped by the scan, because they are never pushed.
- Documented placeholder paths and generated values are no longer reported as leaks.
