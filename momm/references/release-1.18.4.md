# MOMM 1.18.4 release notes

- Setup Center links to the public download, the GitHub repository, the MOMM website, and 42.uk alongside the private review ledger.

- Setup Center explains when it cannot safely open saved reviewer settings and links to permission recovery. Built-in CLI setup remains available. Once settings can be opened, refresh to resume using the saved entries.
- Getting started, provider updates, and signed MOMM upgrades have direct links. The toolbar scrolls with the page so it cannot cover the setup controls.
- The CLI table offers batch updates only for detected installations with a confirmed update and supported command. Antigravity retains a separately confirmed native update action. On Windows, Gemini gets additional time to report its installed version.
- **Set up & update CLIs** takes users from missing-program installation to a fresh update preview. A single progress panel shows the current installation phase, queued providers and confirmed version changes.
- The [updating guide](updating.md) covers the signed preview, older releases, and keeping private ledgers and reviewer settings in place.
- The project history separates documented releases from retrospective accounts of earlier work.

## Downloads and upgrades

During release testing, an update notice may precede the signed tag. If the tag is unavailable, keep your current installation and wait for the signed release before retrying.

Use the [signed installer and updater](https://marroccofella.github.io/skills/momm/install.html) for a working installation. Keep the existing checkout and its private ledger in place.

After publication, look under Assets for `momm-1.18.4.zip`, its `.sha256` checksum and a signed `.jsonl` provenance bundle. [Verify the source archive](https://github.com/marroccofella/skills/blob/main/momm/references/downloads.md) against the signed tag before extraction. The ZIP contains no Git history or update receipt.
