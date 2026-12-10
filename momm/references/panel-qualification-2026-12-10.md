# Reviewer qualification for MOMM 1.18.2 · 10 December 2026

Four of seven requested reviewers returned a countable review on the published 1.18.1 dispatcher (`99b5819`). Each route received one attempt in the full panel. The synthetic fixture contained a reproducible arithmetic error. A separate clean control corrected that error. Codex served as governor.

| Reviewer | Seeded full panel | Separate clean control |
| --- | --- | --- |
| Claude | Found the error and rejected the change | Accepted |
| Antigravity | Found the error and rejected the change | Accepted |
| Grok | Found the error and requested a change | Accepted |
| Recovered remote Bumbler | Found the error and rejected the change | Accepted |
| Copilot CLI 1.0.121 | Stable refused three unrecognized event types | Same refusal |
| Second remote Bumbler | Model endpoint did not answer; peer was offline | Same failure |
| Local NPU Bumbler, GPT-OSS 20B | Found the error; the dispatcher refused the response because the summary was missing | Omitted while the NPU was in use |

The seeded and clean six-route controls each finished 4/6. The dedicated seven-route panel finished 4/7. A separate Copilot-only comparison finished 1/1. Each result belongs to its own run.

## What the release integrator can act on

1. **Copilot.** With the same CLI and seeded input, the dispatcher at `60f55c53` accepted a valid rejection in 16.9 seconds. Stable refused `session.start`, `session.model_change` and `instruction.update`. The handling for these metadata events is already on main. Retain it when assembling the candidate, preserve the final-answer validation, and run the live comparison on the exact candidate commit. The pinned transport suite passed 32/32 checks.
2. **Remote reviewers.** The restored reviewer passed both controls. For the offline reviewer, verify model discovery from the coordinating client after the operator restores connectivity. Then record both remote reviewers together in the same candidate panel.
3. **Local NPU.** The dedicated FastFlowLM 1.0.13 run used the physical NPU. Windows recorded a 74% compute sample for its serving process while MOMM was the only connected client. The review identified the defect but omitted the required summary, repeating the earlier failure. Change one output instruction or supported schema setting at a time. Verify both a grounded finding and a clean control through the ordinary dispatcher.
4. **Installation.** The scoped stable link was created successfully. The overall installer returned exit 1 because it found two different discovery targets with the same displayed version. Surface the link outcome separately from the inventory conflict and show the resolved commit. On this host, Windows Application Control also prevented fresh signature verification. The live tests used an existing clean release checkout whose tag, commit and tree matched the published release.

Eight stable regression test files passed, including 200 review-answer checks. The open release gate is a live run on the exact candidate revision with all requested reviewers counted, followed by the clean and representative-diff controls. Include per-route outcomes and attempts in the operator record.
