# How MOMM became a review system

Retrospective compiled 29 December 2026 · [Five technical papers](papers/README.md) · [Version register](references/release-history.json)

A workflow can produce exactly the wrong image and still return success. A reviewer can confidently describe a bug in a line the patch just deleted. These failures pose the same question. **What would count as evidence that the result is right?** The private work below concerns how to connect tools. The public code shows when independent review, reproduction and a recorded decision became part of that process.

## Before the public repository

**Maintainer account, dates open.** The maintainer identifies *General Intelligence Network* and work on *Promptus assistance for workflows* as private predecessors of MOMM. The latter is a description of the work. The surviving material reviewed here does not establish a formal product title, the order of the names, a continuous codebase or a version sequence. The five [2018–2023 papers](papers/README.md) reconstruct feasible designs. Their dates describe technology available at the time. Assigning these names to specific papers would require additional evidence.

**Private documentary evidence.** This summary distinguishes file creation, modification and message dates in UTC. Files were editable, so these dates cannot establish when a particular passage was written or a build shipped.

| Date evidence | Record examined | What it supports |
|---|---|---|
| Created 6 Mar 2023, modified 6 May 2023 | Planning workbook | Promptus appears by name. The entry says little about the architecture. |
| Sent 14 Dec 2023 | Team update | The team mentions Promptus testing. This does not establish a model router. |
| Created 16 Dec 2024 | ComfyUI technical guides | The surviving text connects node-based workflows with Promptus and the Cosy ecosystem. This is design documentation. |
| Created 4 and 11 Apr 2025 | Promptus task sheet and QA workbook | Planning for workflow execution and tests of generated output delivery. The workbook title says 15 April. Its creation date is four days earlier. |
| Created 4 Jul 2025 | Model and Cosyflow parameter catalogue | Workflow names, settings and issue tracking appear together. A model name alone would be insufficient to reproduce a run. |

**Public corroboration.** The [42.uk Promptus tutorial](https://42.uk/blogs/comfyui-in-promptus-install-generate-save-workflows-full-tutorial.html) carries a 26 January 2026 byline and a 27 October 2026 revision. It documents generating an image and saving a workflow. Cosyflow is a workflow term in the records, and ComfyUI is a tool. Neither is established as an earlier name for MOMM.

**Lesson inferred from the records.** Test the handoff. A generator can finish while the intended recipient still has no usable output. A useful regression test follows one input through generation, delivery and reopening. In review software the analogous check follows a finding from the exact input to a reproducible test and a decision. This is an interpretation of the records, with no measured historical success rate.

## From the first commit to signed upgrades

Commit dates below use the author's recorded offset. Publication dates use GitHub Releases in UTC. The [register](references/release-history.json) distinguishes releases, code milestones, tags and notes. Its source links allow each entry to be checked independently.

| Date in 2026 | Milestone | What changed |
|---|---|---|
| 16–17 Aug | [First commit](https://github.com/marroccofella/skills/commit/bee672c8e57e3607e7cde4f8949f9508d22bad18) and [multi-llm-review 0.1.0](https://github.com/marroccofella/skills/releases/tag/v0.1.0) | The commit was made at 23:16 on the 16th at UTC−05, already the 17th UTC. Codex, Claude Code and Antigravity were reviewer routes. The driving agent excluded itself and recorded dispositions. |
| 17 Aug | [Rename to Mixture of Model Modality](https://github.com/marroccofella/skills/commit/114e3ae8351dac686b5ac26bfcfd399a3435c557), 1.0.0 code milestone | Copilot joined after the rename. [Report digests](https://github.com/marroccofella/skills/commit/b43d1460cd448f60e1fce9a7d4f545ab59da9457) made it possible to check which report a reviewer meant. A digest alone cannot establish correctness. |
| 18 Aug | [1.1.0](https://github.com/marroccofella/skills/releases/tag/momm-1.1.0) and [1.2.0](https://github.com/marroccofella/skills/releases/tag/momm-1.2.0) | Five routes including Grok were already present in 1.1.0. The next release distinguished public evidence from a private workspace dashboard. |
| 18 Aug | 1.3.0 code milestone | Completed reviews rebuild the private dashboard. |
| 18 Aug | 1.3.1 tag | Copilot and Antigravity contracts move to prompt files. |
| 18 Aug | 1.4.0 tag | Owner-only POSIX evidence permissions and more visible ledger links. |
| 18 Aug | 1.5.0 tag | Cached version notices. The register then jumps to 1.9.0. |
| 23 Aug | [1.9.0](references/release-1.9.0.md) code milestone | Guided setup in a browser on the local machine. |
| 23 Aug | 1.9.1 tag | Host validation and verification-state fixes. |
| 23 Aug | [1.10.0](references/release-1.10.0.md), [1.10.1](references/release-1.10.1.md), [1.10.2](references/release-1.10.2.md) | Setup probes ran in isolation. The narrow-screen corrections illustrate why a layout test needs to wait for the provider cards to populate. |
| 4 Sep | [1.13.0](references/release-1.13.0.md), [1.14.0](references/release-1.14.0.md), [1.14.1](references/release-1.14.1.md) | 1.13 reconciled public 1.10.x with installed 1.11/1.12 work including read-aloud and attachments. The separate 1.12.1 candidate stayed out. Critique prompted clearer evidence and revised public claims. |
| 13–28 Sep | [1.15.0](references/release-1.15.0.md), [1.15.1](references/release-1.15.1.md), [1.16.0](references/release-1.16.0.md), [1.16.1](references/release-1.16.1.md) | Explicit signed updates, a staging correction, cost and reviewer measurements, and safer Windows command selection. |
| 3–6 Oct | [1.17.0](references/release-1.17.0.md), [1.17.1](references/release-1.17.1.md), [1.17.2](references/release-1.17.2.md), [1.17.3](references/release-1.17.3.md) | Roles and typed claims made coverage visible. Patches addressed Copilot events, test reliability and slow command startup. |
| 3–4 Nov | [1.18.0](references/release-1.18.0.md) and [1.18.1](references/release-1.18.1.md) | Self-hosted reviewers called Bumblers joined the pool. Setup work described in [1.17.4 notes](references/release-1.17.4.md) shipped in 1.18.0. It had no separate publication. |
| 27 Dec | [1.18.2](references/release-1.18.2.md) at 01:11 UTC and [1.18.3](references/release-1.18.3.md) at 15:42 UTC | Guided onboarding and updated review rules preceded ledger-preserving upgrades and rollback. [1.18.3](https://github.com/marroccofella/skills/releases/tag/momm-1.18.3) targets [ef81edb](https://github.com/marroccofella/skills/commit/ef81edb15255590aebd9d81c9e8d290cacd11416). A later default-branch commit can contain compatibility changes without changing that release. |

## How to investigate or correct this account

Compare the [1.18.2 protocol](https://github.com/marroccofella/skills/blob/momm-1.18.2/momm/SKILL.md) with the [1.18.3 updater notes](references/release-1.18.3.md). The first governs how to judge changed code. The second protects the evidence through an upgrade.

Compare the register's `published_date` with GitHub's `published_at` (`publishedAt` in the CLI). Creation can precede publication, as the [1.18.1 record](references/gates-1.18.1.md) illustrates. Separately, fetch tags and compare the tag's commit with `verification.revision` where recorded.

```sh
git fetch --tags origin
git show -s --format="%aI %H" bee672c
git log -1 --format=%H momm-1.18.3
gh release view momm-1.18.3 --repo marroccofella/skills --json publishedAt,tagName
```

These checks identify revisions and dates. Follow the [verification guide](https://marroccofella.github.io/skills/momm/releases/bootstrap.html) before installing.

For a correction to the private history, supply a publishable excerpt, its provenance, and a date with its meaning (authored, tested or published). A dated record naming both projects would strengthen the lineage. Keep private ledgers, customer data and credentials out of public issues.
