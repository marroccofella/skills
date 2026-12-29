---
title: "When should a local router escalate?"
dateCreated: "2026-12-29"
temporalCoverage: "2023-09/2023-12"
genre: "Retrospective technical reconstruction"
---

# When should a local router escalate?

[Retrospective white paper 5 of 5](README.md) · September–December 2023 · Written 29 December 2026

Reconstructed design and proposed experiment. No historical test results are asserted.

**Question.** Can a local first pass save work without hiding difficult cases?

Mistral announced [Mistral 7B](https://mistral.ai/news/announcing-mistral-7b/) on 27 September 2023 and described [Mixtral](https://mistral.ai/news/mixtral-of-experts/) on 11 December. Mixtral selects experts inside a model. An application router chooses which independent service receives a request. One decision does not confer permission for the other.

### Proposed design

Apply a data-sharing policy before scoring difficulty. Keep restricted work local, with a human fallback if the machine cannot process it. For shareable work, use a local classifier to distinguish simple transformations from ambiguous changes requiring more context. Escalate an uncertain classification only to a permitted route. Track cold starts, queue time, inference, retries and verification separately.

A short change to a permissions check can have more consequences than a long documentation edit. Input length alone is a poor proxy for the cost of a mistake.

### Test and interpretation

Build a labelled set of short consequential changes, long routine edits and ambiguous tasks. Compare local-only, remote where permitted, and selective routing on the same inputs. Include a disconnected remote service. Measure missed defects among locally accepted cases, end-to-end median and 95th-percentile latency, and total cost per verified result. Inspect every attempted transfer of restricted data.

**Hypothesis.** Selective routing may reduce remote calls while increasing tail latency when a local queue precedes escalation. Reject a policy that leaks a restricted request even if it wins on speed. For MOMM, report unavailable reviewers separately from reviewers that completed and found nothing.
