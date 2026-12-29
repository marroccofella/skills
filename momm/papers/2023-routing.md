---
title: "Testing whether a second reviewer helps"
dateCreated: "2026-12-29"
temporalCoverage: "2023-02/2023-08"
genre: "Retrospective technical reconstruction"
---

# Testing whether a second reviewer helps

[Retrospective white paper 4 of 5](README.md) · February–August 2023 · Written 29 December 2026

Reconstructed design and proposed experiment. No historical test results are asserted.

**Question.** Does another reviewer find a defect that the author missed?

Anthropic announced [100K context windows](https://www.anthropic.com/news/100k-context-windows) on 11 May 2023. Meta published [Code Llama](https://ai.meta.com/research/publications/code-llama-open-foundation-models-for-code/) on 24 August. The concrete pairing here is therefore a late-August example. Long context and code specialization are reasons to try the pairing, with no guarantee of independent errors.

### Proposed design

Give a code specialist a small patch. Give a second reviewer the same patch and the surrounding contract. Withhold the first verdict until both have submitted a claim, a line of evidence and an input that would demonstrate the problem. A human runs the proposed checks against both revisions.

Suppose the contract accepts values through 100 inclusive. A change from `n <= 100` to `n < 100` rejects 100. A review that discusses only 99 and 101 can sound thorough while missing the only changed integer.

### Test and interpretation

Compare single review, a second pass by the same model, and a different reviewer at matched time budgets. Include the faulty edit, its repair, and an unchanged control. Vary the threshold and reverse the direction of the patch. Count reproduced defects, false alarms on repairs and controls, and time to a verified decision. Record timeouts separately.

**Hypothesis.** A second route helps only if it contributes additional verified detections at an acceptable false-alarm rate. If it flags the repaired version too, inspect whether the reviewer read the removed line as current code. This is why a review needs to identify which side of a change its evidence describes.
