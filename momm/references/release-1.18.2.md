# MOMM 1.18.2 development candidate

The published stable release remains 1.18.1.

- The merged onboarding work guides users through discovery, installation, provider sign-in and explicit sample verification. It shows progress and recovery actions for installer runs. `node install.mjs` now also installs any missing standard reviewer programs with each vendor's own installer. `--links-only` skips that, and `--dry-run` shows the commands first.
- Copilot recognises additional session metadata, including custom-agent inventory. Unknown events, inventory errors and unsuccessful terminal results still fail closed. An instruction update requires a fresh completed answer. Copilot CLI 1.0.129's managed-settings notice is accepted only when Copilot says it resolved those settings.
- A rejected text scope entry names its zero-based index and whether the quote, assessment or both failed. It does not echo those fields or change what qualifies for a vote.
- A quote copied from one side of a diff now follows the same rule as any other quote: whitespace runs and typographic look-alikes are set aside, and every other character must match. Removed and added lines still cannot be mixed, and a quote cannot cross hunks. This applies to every reviewer.
- A Bumbler that is sent a diff with deleted lines also gets the code after the change, worked out from the diff itself and kept in the untrusted part of the prompt. Diffs whose line counts do not add up, and views over 20 KB, are sent without it. Other reviewers' prompts are unchanged.
- The governor records decisions by stable item ID. The ledger separates unresolved findings, deferrals and damaged rows. Review summaries show coverage and the first recovery step.

An endpoint timeout and an invalid model answer are separate outcomes. A correct observation in a rejected answer does not qualify that reviewer for quorum.
