# MOMM 1.18.2

MOMM 1.18.2 is the signed stable release. It adds guided reviewer setup, compatibility with current Copilot session events, and clearer review evidence and diagnostics.

## Install or upgrade

Follow the [official installation and upgrade guide](https://marroccofella.github.io/skills/momm/install). For an existing verified checkout, run this preview from the skills clone before applying the upgrade.

```text
node momm/scripts/multi-review.mjs update --dry-run
```

After reviewing the preview, run `node momm/scripts/multi-review.mjs update --apply`. Add `--accept-protocol` only if you accept the protocol changes shown in the preview.

**Installer behavior change.** The standard installer can now install missing reviewer CLIs using the providers' own installers. The standard set is Codex, Claude Code, GitHub Copilot, Antigravity, and Grok. Preview with `--dry-run`, or use `--links-only` to link skills without installing reviewer CLIs. Account sign-in remains a separate step.

## What changed

- Setup Center guides reviewer discovery, installation, sign-in, and verification with a synthetic sample. It shows installer progress and recovery actions. Windows maintenance resolves the installed Grok executable and directs desktop-bundled Codex updates to the desktop app's update channel. Antigravity eligibility failures show fixed guidance without repeating provider continuation links.
- Copilot recognizes additional session metadata, including custom-agent inventory and successful managed-settings notices. Unknown events, inventory errors, and unsuccessful terminal results still fail validation. An instruction update requires a fresh completed answer.
- Scope validation identifies the text entry and field that failed. Reviewers may quote one side of a diff hunk with or without its line markers. Quotes still have to match the source under the documented rules. They cannot combine removed and added lines or cross hunks.
- A Bumbler is a reviewer backed by a model you run locally or on your private network. When a diff removes lines, MOMM can also show Bumblers the code after the change. MOMM omits that extra view if the diff counts do not match or the view exceeds 20 KB.
- New governor decisions bind to stable item IDs. The ledger lists unresolved findings, deferrals, and damaged decision rows separately. It can preview historical decision repairs without modifying the original records. Review summaries show coverage and the first recovery step.

A reviewer timeout and a response that fails validation are recorded separately. A rejected response does not count toward review quorum.
