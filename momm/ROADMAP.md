# MOMM Roadmap — alignment record

Follow-up candidate on the published 1.18.1 source. First-run setup identifies the
machine and project, explains launcher discovery, and leads with one reviewer.
Saved Bumblers have a read-only model-list check and an explicit sample review bound to the displayed model and address. Setup samples exclude personal and project guidance. Local review cards
show the last recorded result with its run ID. Copilot accepts the three session
metadata events reported by Legion, while unknown events and terminal failures
still refuse. Live Copilot and mixed-pool qualification remain separate from
the offline compatibility checks. The local candidate also handles Copilot’s instruction.update event, launches Antigravity with agy, and reports the elapsed time and dispatcher phase during a connection check. Antigravity readiness uses its own model catalog. An explicit signed-out result routes users to interactive sign-in and keeps unattended verification from starting a browser consent flow.

8 December 2026: proposed 1.18.2 scope. This is a proposal; none of it is implemented. It comes
from a week of lab work in which locally hosted models reviewed each other's work, and from the
MOMM evidence on one machine: 11 evidence folders, 129 review runs, 990 findings. 91 runs raised at
least one finding; 50 of those have no disposition the ledger can count, and they hold 684 findings
(69%). 40 disposition rows use field names the ledger cannot read (in one project all 34 of its
rows use `agent`/`decision`/`item` where the ledger expects `reviewer`/`disposition`/`suggestion`),
so they land under "unattributed" and "other". There are 19 completion receipts, 16 of them in one
project: the protocol works where it is followed. In 28 runs (22%) no external reviewer completed.
With so few decisions recorded, the track record, `investigation_order`, `verify_first`, the
scorecard and the planned persona measurement have little to learn from. Proposed as a small
patch, as 1.18.1 was, with every report change additive (rule of thumb 1). It adds to the items
already deferred to 1.18.2 below.

- **1. Close reviews by stable finding ID.** One command applies, rejects or defers a finding by
  the stable ID `governor.mjs --run` already prints, checks the row when it is written, and is safe
  to run again. The ledger shows outstanding items, and shows malformed historical rows separately
  from undecided findings. Malformed rows are kept as they are; any repair is previewed before it
  is applied. Acceptance: a fixture holding one decided run, one undecided run and one malformed
  file produces exactly those counts and keeps the two kinds of problem apart.
- **2. Lead the summary with coverage and disagreement.** SKILL.md step 9 asks only for the
  disposition table. The summary should open with one line: local checks passed · external
  reviews completed · findings awaiting decision (for example "Local checks 8/8 passed · external
  reviews 3/4 completed · 5 findings awaiting decision"). A check with no evidence shows "not run",
  never a pass. When reviewers accept code that fails a local check on the same revision, the
  summary shows the contradiction. The same line belongs on the dashboard. Already shipped, and
  kept: the terminal's "N routes did not review", the ledger's "no verdict — 0/N completed" badge
  (1.11.1) and the quorum check at completion. One December verification shows the need: its local
  checks reached 8/8 (6/8 before a correction) while its two fresh review runs completed 0/4 and
  0/2 external reviews (`timeout`, `authentication_required`, `error`, `error`).
- **3. Explain the first step that failed.** Tell apart an unreachable endpoint, a required
  sign-in, an unsupported request setting and an invalid review, each with one recovery action.
  When a model-list check succeeds and the review is then refused, show both events. A timeout on
  its own leaves the cause open. The setup sample review uses the same model and request settings
  as an ordinary review, with synthetic input. Three cases from the lab, as additive detail inside
  the existing closed status vocabulary rather than new statuses: (a) an operating-system
  code-integrity block, such as Windows Smart App Control refusing an unsigned runtime (exit
  `0xC0E90002`): the recovery is the vendor-signed build, and MOMM never suggests switching the
  protection off; this matters for native reviewer binaries and Bumbler servers on Windows; (b) an
  unsupported request setting, naming the parameter the error names (a model's chat template
  refused `reasoning_effort: medium` with HTTP 400); this joins the deferred per-Bumbler sampling
  settings; (c) tokens per second recorded for each Bumbler request, so a timeout on a throttled
  backend (power cap or heat) is not counted against the model. Bab's fall from about 21 to under
  6 tokens a second (2 November, below) fits this pattern.
- **Say which part of a quoted scope failed.** A prepared two-file patch by Hal (commit
  `099d9dda` on top of `60f55c5`, on branch `hal/momm-1.18.2-quote-assessment-refusals`, draft
  PR #83) makes a scope refusal
  name the entry and whether its quote, its assessment or both failed (`reviewed_scope[1]: ...`),
  without showing either text. It builds on the private `quotationDiagnostics` from 1.17. Checked
  on 8 December in a scratch copy: it applies cleanly to `60f55c5`, and its new regression test
  fails without the change and passes with it.
- **Document Bab's per-run guidance.** On 30 November Bab returned a valid REJECT on a faulty
  control (75.7 s) and a valid ACCEPT on its clean counterpart (24.5 s), one attempt each, with
  this instruction passed per run as `--guidance 'bab=<instruction>'`:

  > For reviewed_scope, choose one short complete line you actually reviewed. Copy that line
  > character for character from the artifact into the quote field. In the separate assessment
  > field, explain in one sentence what you checked on that line. Before submitting, verify the
  > quote occurs in the artifact.

  The same instruction saved in Bab's registry entry returned malformed JSON on a clean control.
  Each is a single sample and the cause of the difference is not known, so the per-run form is
  documented as the working invocation until it is.
- **Qualify Bob and Bab on usefulness as well as validity.** A full panel on 30 November
  (`rev_20261130192751_c9500316e666`) completed 5 of 6: Bab found the planted CRITICAL, and Bob
  returned `error` ("model server did not answer"), so a quorum of 6 got 5. Bab's first review on
  1 November noticed a seeded `||` bug and still returned ACCEPT (below): a valid reply is not the
  same as a useful one. Bob and Bab qualify when the same full panel passes on three separate runs,
  with every attempt kept. In each run both return their own valid review, flag the planted defect
  with a grounded finding, raise no false CRITICAL on a clean control, and quote the real diff in a
  way MOMM can verify. Three passes show repeatability on those cases only, not a reliability
  percentage.

For 1.19 the headline question is: does MOMM find more verified defects than the governor working
alone, at the same cost and time? It is measured with the governor's own findings sealed (hashed
and timestamped) before the peer reviews are revealed. That question and the lessons that support
it are in the
[ideas register](references/ideas-register.md#119-candidates-lessons-from-local-model-lab-work)
with their "worth doing when" conditions. Release notes for this work cite counts only: no finding
text, paths or project names.

4 November 2026: 1.18.1 is released (signed tag `momm-1.18.1` on `99b5819`): a switch to keep a
saved Bumbler out of default reviews, and a precise reason when a summary is refused. See the
[gate record](references/gates-1.18.1.md). Deferred to 1.18.2: a pending-save test for the switch,
a no-call assertion for a switched-off Bumbler's preflight, per-Bumbler sampling settings, and a
permanent `--max-bytes` regression.

3 November 2026: 1.18.0 is released (signed tag `momm-1.18.0` on `4ef1698`), with the 1.17.4
Setup Center fixes folded in and native transport out, on the owner's decision of 2 November. See the
[gate record](references/gates-1.18.0.md). The 1.18.1 backlog holds the final review's
deferred suggestions: more Bumbler and media tests, refactors of compact code, and a
permanent `--max-bytes` regression.

1 November direction, from the owner: a Bumbler is an ordinary reviewer in the
pool, a lower-powered open model the owner runs. Its route is
`bumbler-route.mjs` and `bumbler-client.mjs`: it joins by name in `--reviewers`
and takes the same prompt, containment, validation, evidence and statuses as a
CLI reviewer. It carries no credential, so saved addresses are limited to the
tailnet range and loopback; an address is not application authentication, and
review text goes to that address. A saved Bumbler joins default runs and a valid
review counts towards quorum like any other. What it raises reaches the governor
even when its quotes fail,
marked `quotes_unverified`. Settings live in `bumblers.json` in the reviewer home and
are managed in the Setup Center under Bumblers in the review pool; the Bumbler Bees
cards are separate OAuth drafts.
The signed OAuth pilot, native gate, holds, witness and physical-release work is
not used by this route and is no longer a gate for a Bumbler reviewing. Older
entries below describing those as release gates are history. The default native
entry still refuses.
First real review, 1 November: run `rev_20261101143551_01caeb4ab2d0`, one request,
about 47 seconds on Bab. The transport worked. On a synthetic file with a seeded
`||` bug the model noted the condition was always true, yet returned ACCEPT with
no findings. One sample, not a quality measure.

2 November, Bab on eight real diffs (four with a known bug, four clean), same
model and engine throughout: plain guidance 5/8 right, her own guidance 5/8,
seven valid replies each; independent adjudication marked some of those calls
partly right. A small GPU slowed from about 21 to under 6 tokens a second after
five minutes of sustained work. `rest_seconds` (0 to 3600) now pauses one
Bumbler between requests in a run. In a test that paused 90 seconds between
requests from outside MOMM, before this setting existed, she stayed at 17 to 21
tokens a second with no timeouts, and all seven answers that could be compared
were byte-identical to the unpaused run. The setting itself is tested only
against a stand-in server so far, not on her. A
`frequency_penalty` and a server-enforced JSON schema were tried and removed:
the schema mostly failed on her server and neither improved answers. A reply
closed with one stray brace is now still read. Native transport is not part of
1.18. Details: [release-1.18.0.md](references/release-1.18.0.md).

31 October audit continuation: the remaining OAuth-vault and retired legacy
store revocation checks now distinguish verified absence from an unreadable
marker. Any marker entry, including a dangling link, refuses before record
bytes; inspection errors refuse as well. Synthetic actual-method controls cover
EACCES, EPERM, EIO, present/dangling markers and verified absence. No credential
or native operation is performed by those controls. The old optional-key
proposal is explicitly archived; current direction remains OAuth-only. The
[store refusal guide](references/bumble-ledger-recovery.md) documents retention
of incomplete/empty roots and exact coupled files. It is not an implemented
recovery or identity-migration tool and cannot release unknown work.

31 October source-path compatibility follow-up, qualification pending: ordinary
source files with device-like basenames use literal Windows namespace paths;
private evidence keeps its portable filename restrictions. Source references also
retain the portable separator, punctuation and trailing-dot/space grammar on
POSIX; legitimate nonportable POSIX names can therefore be refused. This is a
known compatibility restriction, not full POSIX filename qualification. Existing linked-path,
regular-file, size and source-hash checks remain in their respective consumers.
Real recordCheck controls cover source aliases separately from private-evidence
refusals. Older Windows/native qualification and the full candidate remain open.

31 October follow-up, qualification pending: relocated evidence checks existing
POSIX directory identities as well as path spellings, closing a case-alias
containment gap. Nine modeled identity cases and the native filesystem probe
are separate evidence; new hosted macOS qualification is still required.
The standalone updater applies the same identity and inspection-refusal rules;
its modeled controls and native agreement matrix are separate from activation.
Temporary OAuth admissions require a primitive string request digest without
coercing arrays or objects, and copy one validated descriptor snapshot rather
than rereading caller-controlled properties. Stored reviewer profiles reject
unknown fields and invalid shapes. DNS root-dot aliases now share one canonical
connector/resource identity. Inconsistent legacy endpoint state refuses without
rewriting its bytes or migrating held work; owner reconciliation remains explicit.
Empty query/fragment delimiters are refused as API bases. Native probe success
metadata is published only after the assertion passes.
These are source repairs, not native activation, a real BAB review or a release.

31 October development repair, qualification pending: reviewer drafts now accept
OAuth/account sessions only; unsupported legacy choices are quarantined as inert
metadata without automatic conversion. Unrelated OAuth drafts stay accessible,
and explicit archive/purge remains available. The issued-key worker is retired and refuses before input or
credential access. New reviewer names are blank rather than machine-specific.
The unpublished 1.17.4 entry is removed from the published-release array.

Capacity and stage stores now bind state to a separate initialization record and
refuse missing components, retained empty roots or legacy state instead of
silently starting empty. Only a newly created store root can initialize.
This detects component loss; it does not authenticate a whole-folder rollback or
replace an external durable state authority. Original holds are not migrated or
released. Portable evidence references refuse backslashes, drive/stream syntax
and traversal. Late shadow answers are withheld while original worker axes remain
recorded. Conservative Bearer redaction remains intentional.
An uninspectable stage intent now refuses instead of being treated as absent,
and token expiry is anchored before exchange with response latency deducted.
The Setup Center's mocked image probe also runs with spaces in its fixture path.
POSIX ledger commits now flush the containing directory after publication; a
failed flush reports a possibly published outcome requiring reconciliation,
preserving the private cause. Stage cleanup faults preserve the primary error. Controlled ordering tests do not certify power-loss
recovery, and Windows still has no qualified directory-flush primitive here.

The closed policy describes the default native entry, not arbitrary in-process
host compositions. The unsigned shadow seam is no longer exported by that entry.
The signed OAuth pilot remains an unqualified trusted-host component. Protected
service identity, storage/rollback guarantees, backend physical completion,
historical hold reconciliation and one genuine BAB review remain release gates.
These source repairs are not a full-pack pass, live activation or release.

27 October 20:08 development checkpoint: the separate OAuth discovery/code-exchange
transport now has 24 mocked checks, and the canonical worker has 32 mocked/in-process
integration checks plus corrected exception/stdin controls. Both source scopes
received 2/2 usable peer responses, explicit dispositions and byte-bound local
completion receipts. These are component receipts, not native/BAB qualification.
The owner-approved narrow redaction repair passes its failing-before/passing-after
control and 752 synthetic preservation cases. The broader dispatcher review has
only 1/2 usable responses; its numeric, JPEG-header/bounds and repeated-finding-ID
regressions were reproduced and repaired. Its quorum remains open.
No real OAuth issuer/consent host, native caller/supervisor activation, authoritative
backend/physical-release observer or historical-hold reconciliation has been
qualified. No real BAB review or fresh complete pack is claimed. Stable 1.17.3 and
installed settings/permissions remain unchanged;1.18 is unreleased.

27 October 18:46 continuation: native entry now receives the owning project/run
identity after original report persistence (same dispatcher-fragment test fails
before and passes after). A separate OAuth peer worker consumes original private
frames without a service-key file, checks canonical request/schema/system bytes,
uses a numeric Tailscale socket with separately pinned TLS identity, and retains
unknown 5xx/disconnect/deadline outcomes. Mocked HTTPS controls cover its new frame
budget and closed standalone entry. No native policy, trusted host broker,
issuer/consent deployment, backend observer or live inference is activated.

27 October offline connector continuation: a separate canonical-peer OAuth handoff
now preserves the actual peer request bytes, schema/system/artifact hashes and
host-bound original association in a one-use private stdin frame. Default denial
precedes private input; revocation and the absolute 180-second limit are checked
again at release. This is candidate frame custody only: no OAuth transport,
issuer registration, native activation, backend release observer or reviewer-pool
eligibility is inferred. The issued-key shadow worker remains separate and disabled.

**Published manifest version:** `versions.json` (`momm`) names the current release.
Today they say **1.18.1** for publication. Stable is **1.18.1**, signed tag `momm-1.18.1`,
released on 4 November 2026 after exact-main CI and six hosted lifecycle cells passed.
1.17.4 was folded into 1.18.0 and has no tag of its own. Nothing else
in this file gets to say "current". Website notes live in
[references/site-changelog.md](references/site-changelog.md).

The public 1.17.4 candidate continues on `test/momm-1.17.4-public`; the local
`dev/momm-1.18` branch includes its changes but cannot publish a 1.17.4 tag. Its
publication gate stays separate and precedes any proposed 1.18 release.

## Website and public feedback (separate repository maintenance)

2 October reviewer-diagnostics addition (published in the signed 1.17.0 release): the suite runner
prints a start line before each suite. Opt-in `--save-report --commit <full SHA>`
saves original-run JSON and complete captured failure streams in newly allocated
private evidence storage. `MOMM_EVIDENCE_HOME` uses the same project-specific external
storage and privacy checks as MOMM's review evidence. The commit is explicitly
caller-supplied, not verified by this runner; reviewers must still prove HEAD and
a clean tree. Reruns never
rewrite the original report. Permission inspection failures refuse storage and
do not repair ACLs. No automatic failure classification or release approval.

The September 2026 website proposal simplifies the homepage, groups approved films
in a media gallery and adds a bounded public release-metadata observer. It is not
an installed-skill update or a 1.16.1/1.17 release claim. Exact audit identities,
version boundaries, reviewer rulings and deployment prerequisites are recorded in
[the website improvement work record](../docs/momm/improvement-plan.md).
The observer proposes follow-up in one GitHub issue per stable release; it never
executes model suggestions, exports private ledgers or authorizes its own fixes.
The homepage workflow extension adds an explicitly illustrative, browser-only
prompt-to-evidence flow with one governor, read-only reviewers, quorum failure and
claim-reproduction paths. It is website teaching material, not a new runtime feature
or an independent benchmark; publication state belongs in the site changelog.

## Now / next / later

### 27 October 2026: temporary OAuth authority core (unreleased, not deployed)

The bounded pilot now has a zero-dependency in-process authorization-code/S256
issuer core, compatible with the existing MOMM PKCE client. It requires an
external authenticated consent host, exact client/redirect/resource/scope/model
bindings, single-use short-lived codes, five-minute opaque tokens, revocation
and one inference admission capped at 1,024 output tokens and 180 seconds.
It has no API-key adapter, listener, browser login, backend invocation or native
activation. Restart invalidates grants, not backend reservations. Its local
cryptographic exchange tests are not a real BAB review or a release gate.
SB2 deployment, authenticated consent/TLS transport, protected native host,
authoritative backend observation and independent source quorum remain open.
Historical 167-command packs cover their recorded bytes, not this new module.
Governor-authored mutation controls now check scope/model defensive copying,
the advertised token lifetime and explicit refusal codes. The test summary no
longer presents uninstrumented zero counters as observed safety evidence. These
are local test-quality changes, not deployment or native-review qualification.

### 22 October 2026: measured offline CI budgets (unreleased)

The 19 October frozen Windows Node 22.16 pack completed 167/167, exit 0, without
timeout, and its 494 selected text/code/doc source hashes matched before/after.
That is distinct from the older 166-pass/interrupted attempt and isolated rerun;
it does not qualify hosted CI, other platforms, native BAB or a release.

An actual failing-first workflow regression reproduced a further blocker: the
25-minute safety job and 45-minute sequential release job could not fit the
measured 70m44s pack. Their explicit development budgets are now 100 and 120 minutes,
respectively. Three offline step budgets cover measured slower generation,
unsent-recovery and result-adoption tests with 25% plus 30 seconds of headroom.
The regression retains finite upper bounds and every existing suite; no inference
deadline, reservation rule, runtime containment or release approval is changed.
These workflow/test/doc edits need fresh source review and a new full pack;
the historical 167/167 does not automatically qualify the changed tree.

### 19 October 2026: lifecycle integration and narrower signed budgets (unreleased)

The previously isolated executor lifecycle correction is now in the development
tree: owned result emission/drain and bounded exit, incidental logging on stderr,
undefined/serialization refusal, encoded graph/job bounds before admission and a
null-prototype child environment. A late stdin arrival cannot evaluate a module
after the input deadline has already published refusal. Six actual local
failing-before/passing-after controls and a separate late-input canary preceded
integration; the expanded canonical executor suite contains seventeen cases.
This is code custody and bounded settlement, not OS confinement or a guarantee
of a protocol frame after every native crash. The existing parent supervisor and
disabled native gates are unchanged.

A valid signed one-request plan previously refused because both shadow entry
points required a literal ceiling of four. The development broker now permits an
explicit integer ceiling from one through four, rejects more fixtures than that
ceiling, and records the exact smaller attempt/token budget in shared accounting.
An existing authorization cannot be widened by re-signing changed terms. New
focused controls cover the real before failure, one-request accounting/replay,
invalid ceilings and excess fixtures. All ten focused controls pass after the
actual failing-before run. Current-tree executor 17/17, coordinator 11/11 and full
broker 36/36 suites pass with unchanged bound sources; broker responses are
synthetic and the executor/coordinator use generated local children. This is not
real model quality or backend-release proof.
No owner authority, old allowance reconciliation, signer or physical release is
created by this compatibility correction.

The prior frozen 167-command attempt preserved 166 passes and a final CI-report
suite timeout across the 16–19 October gap, with all 494 selected source hashes
unchanged. A separate isolated rerun passed in 35.256 seconds; it does not turn
the original attempt into a clean pass. Any fresh complete pack must bind these
new source bytes. Local command durations also exceed some hosted workflow
clocks; hosted/platform timing and release gates remain unqualified.

Source review attempts and individual rulings remain private and preserved.
Timeout, invalid output and quota statuses are not votes; the lifecycle candidate
has not completed its required two-response gate. Installed OAuth-only policy,
protected host/signer/caller wiring, a directly assigned human backend operator,
exact backend task/physical-release observation, and live role-quality evidence
still block normal BAB qualification. No installed skill or release is changed.

### 16 October 2026: protected synthetic-plan broker (unreleased, in qualification)

Later 16 October continuation: the owner approved recoverable archival of the
exact thirteen historical scratch files. All private archive copies were flushed
and hash-verified before exact source-file removal. Original reports and failures
are unchanged; historical path-bound checks may now be stale. The prospective
tracked-plus-untracked text audit passed 625 files after archival.

A separate closed-graph execution component captures all ten pinned worker ESM
modules, uses Node's native in-memory ESM parser/linker, excludes ambient loader/preload environment
and uses only the existing host-supplied supervisor. Six offline controls pass,
including actual child imports after all synthetic project copies were replaced.
A development coordinator additionally requires an independently pinned signed
execution-manifest receipt, original sealed whole-piece baseline and current source,
and rechecks receipts/expiry before handing a bounded job to that captured graph.
Its eleven offline controls pass; its actual child refuses nonexistent synthetic
connection material, keeps original token charges/reservation and blocks replay.
This closes the tested project-module-replacement boundary only. It is not an OS
sandbox, a protected signer/approval UI, runtime-binary custody, truthful operator
attestation or a qualified normal/native dispatcher. Those gates remain open.
Two new suites make the current workflow selection 167 registered commands.
Public source review and a fresh complete pack remain in progress. The initial
two public-file review attempts failed private temporary cleanup in the restricted
execution context; their failed quorum is preserved, never counted as review.

Independent review then reproduced five execution boundaries and four coordinator
boundaries with actual failing-before/passing-after records. Native module parsing
replaces raw-text import rewriting; a graph digest is anchored outside stdin,
module identity is non-file-backed, manifest ordering is locale-independent and
capture filesystem errors are sanitized. The coordinator now rejects malformed
approval identity and expired authority before baseline/capture work, revalidates
readiness and uses an owned connection snapshot. Trusted host/supervisor/code
provenance remains a prerequisite, not something these modules can self-attest.
Two broker-test adequacy controls also reproduced missed brand/pin regressions;
their corrected mutation probes now pass. Earlier confounded probe attempts remain
recorded failures, not usable before/after proof. Test summaries now distinguish
measured supervisor invocations from unavailable child socket/material observation.

Earlier 16 October checkpoint (superseded where the continuation above says so):

The development shadow module now contains a protected-plan broker facade. A
separately trusted owner host supplies an Ed25519 public-key pin, an existing
owner-private approval/journal location, the existing owner-global capacity
manager and the existing supervisor. The broker verifies the signed exact finite
synthetic request list, receipt bytes, connection/credential epoch, worker and
broker bytes, expiry and capacity configuration before one-shot publication of
each request claim. Restart, a replaced approval or a different payload under
the same authorization cannot silently grant a replay or refund charges.
Qualification is in progress; this is not a finished normal/native coordinator.
The current generated-signature broker suite passes 26 controls; seven targeted
controls fail for the intended reasons before and pass after narrower fixes.
Current shadow 29, peer-contract 30 and closed-native checks also pass. The two-route
whole-file review met quorum and has 22 rulings: 5 applied/modified, 14 rejected,
3 deferred around complete executable/dependency custody. A final rehash detects
an admission-window change but is not atomic launch protection. Two applied
findings also remain uncertified by the local validator because the reviewer
named a nonexistent shorthand file; neither reports nor paths are forged to
close that coverage limitation. No completion receipt is claimed.
At that earlier checkpoint the canonical broker suite made the catalogue 165 commands; no fresh
165-command pass is claimed. A malformed sibling-step indentation was reproduced
and corrected in the test workflow; both workflows parse with the existing local
YAML parser. Historical scratch packaging still fails the prospective hygiene
audit; attempted archival was blocked before execution and is awaiting owner
direction. All original files, failures and reports remain preserved.
No real signer or approval UI has been provisioned. Signature verification does
not establish truthful reconciliation, human consent, synthetic-source provenance
or protected signer custody. The normal native guard and installed stable skill
are unchanged; no live model test, real credential read or hold release follows.

### 15 October 2026: gateway-error integration follow-up (unreleased)

The independent snapshot's gateway-error correction is now integrated into the
development tree. Actual local failing-first worker and shadow checks reproduced
the incorrect refusal label and the loss of HTTP evidence. Gateway 5xx responses
now remain outcome-unknown, retain status/request metadata and keep reservations
held, with no automatic retry. The result validator rejects contradictory axes.
Boundary tests cover malformed statuses, mismatched transports and Retry-After.
The synthetic test credential remains synthetic; no real secret is reconstructed.
The fresh two-route whole-file review then reproduced three additional boundaries:
UNC/device material paths were accepted, a real localhost TLS oversized response
lost its overflow classification to a synchronous abort, and expired shadow
admission could still launch a child with a forced one-millisecond window. The
same controls pass after local-path spelling checks, first-wins cleanup and an
expiry recheck before launch. A separate failing-first identity control now refuses
overlong run IDs before reservation. The localhost test substitutes only the socket
address; it is not the real Tailscale route, remote authentication or qualification.
Both fresh whole-file reviews met two-route quorum and all 36 items now have
individual rulings (6 modified,30 rejected). Matching current-source local
completion validators pass for these two files only. Expanded canonical worker 32,
shadow 29, peer-contract 30 and closed-native checks pass; separate real owned
localhost TLS controls also pass. This is not a second independent review of the
corrected bytes, a new full-pack pass or native/backend qualification.
The snapshot's running pack is not a frozen test of this development tree.
No native activation, credential import, physical-release claim or release follows
from this correction; the protected broker/coordinator and remote qualification
remain outstanding.

### 15 October 2026: 1.19 research-backed preplanning (not implementation)

The owner requested an extensive comparison of related council, review and agent
projects and a coherent next-version wishlist. The proposed charter is **evidence
before agreement**: source-bound context, explicit disputes, governed empirical
investigation and a narrow host/MCP interface. The full 44-card wishlist, technical
directions, acceptance controls, dependencies, scope recommendation and corrections
to the supplied competitive claims are in [the 1.19 preplan](references/plan-1.19.md).
[The research dossier](references/research-1.19.md) distinguishes selected pinned
source inspection from documentation-only comparisons. Two whole-file planning
reviews met two-route quorum; all 25 items have rulings(20 modified, 5 rejected), and
the corrected document bytes passed local completion checks. These scoped records
are not a second peer review of the corrected bytes, a release promise, native
Bumbler qualification or permission to activate connectors. Existing 1.18
obligations and all historical failures remain.

### 14 October 2026: BAB peer-contract shadow milestone (unreleased)

15 October integrated accounting follow-up: the frozen 163-command Windows/Node
22.16 pack passed with all 474 captured text/code/doc hashes unchanged. That
checkpoint predates later corrections and is not a release or native qualification.
Separate independent probes exposed restored planner admission/investigation
history gaps, a conflicting local release intent checked too late, and a
conservative all-target legacy-store adoption refusal. The planner correction is
now integrated: replay applies the same admission bounds as live planning, records
admission time and investigation success/halt events, and preserves exact outcome
and charge history. Version-two planning journals explicitly refuse undated legacy
history; there is no automatic migration, invented timestamp or hold release.
Twenty-two canonical restoration controls and the existing contract/runtime suites pass.
The expanded sixteen-control stage correction suite passes, as do the same nine
recovery probes and the targeted legacy-store headroom reproduction. Individual
review dispositions and a fresh integrated pack/current-source review remain in
progress. Exact pending reservation metadata
is recovery information only, never permission to release or resend.

The actual planner-file review met two-route quorum and its current-source local
completion validator passed; that receipt covers one file, not the full product.
The subsequent actual stage-file review also met quorum but returned MODIFY.
Failing-first fault controls reproduced admission-intent ordering, a missing-result
recovery window and a lock-descriptor leak. Corrections publish the admission
intent before its state reference, keep a historical missing intent inspectable
but quarantined, reconstruct only an absent result matching the original input
and result hashes at the original time, and close an unverified lock descriptor
without deleting its lock. No partial existing record is overwritten. The expanded
ten-case recovery suite and the existing admission/transmission/evidence boundary
investigations pass. All 22 stage-review items have individual rulings and the
current-source local validator passes for this one file. The two expanded test
files subsequently received separate whole-file quorum and individual rulings;
a fresh integrated pack remains required. These are scoped local records, not
full-product or native qualification.

Subsequent test-source reviews met whole-file quorum: the recovery-test alternative
preserves its earlier failed-quorum attempt rather than pooling votes. The capacity
fixture now distinguishes owner-map refusal from a full slot, observes current
synchronous evidence paths with a positive control, and declares transport
instrumentation unavailable. Isolated mutations reproduced the old weak checks.
The probe harness itself also received whole-file quorum; actual before/after
controls require the intended terminal-refusal error and remove unmeasured activity
counters. A mirrored-origin ENOENT was reproduced and fixed by resolving the
canonical scripts directory in both contexts. Earlier faulty stdin-launch probes
are retained as setup failures, not intended reproductions. Refreshed proofs use
the final harness bytes. One added evidence suite makes the selection 164 commands;
the previous 163/163 checkpoint is unchanged historical evidence, not this pack.
The added evidence suite also has failing-first controls rejecting an unrelated
child failure and an empty success object. It now requires the injected refusal
to execute and positively identifies the selected case and its result counts.
Its first independent attempt failed quorum when one route timed out; that failure
is preserved separately from any later current-source review. Every receipt must
be revalidated after a test-byte change; old proof references are retained with
explicit corrections, never silently promoted to current evidence.
Full current integrated/hosted and broader source-graph gates remain open.
The first fresh 164 attempt found a missing first-statement evidence-home reset
in the added suite:45 commands passed, one hygiene command failed, the active
47th command was intentionally interrupted, and 117 remained unstarted. The owned
offline process tree was stopped only after exact identity verification; the
wrapper saved terminal failure with captured source unchanged. The same hygiene
check failed before and passed after the required reset was added. This is not a
164-command pass; the original partial attempt and all evidence remain preserved.
Later registry/UI source review reproduced four more narrow defects. Seven
item-bound checks failed before and passed after: a failed first lock fstat now
closes its descriptor while retaining the unverified lock name; Undo refuses
missing/invalid/future archive times and restores only disabled metadata; settings
authentication failures invalidate the session even with non-JSON bodies; and an
editor refuses a missing saved connection instead of silently editing a detached
draft. The expanded registry 12-case and production-client 11-case suites pass.
The earlier two source reviews failed quorum on another route timeout and remain
failed; current-source alternate review and a complete pack are separate gates.
The next two frozen 164 attempts remain partial, not pooled passes:79 commands
passed before the registry/UI defects above were independently reproduced, and
31 passed in the following attempt before a later UI session-race reproduction.
Their owned offline children were intentionally stopped and each wrapper saved
terminal failure with its captured source unchanged. Seven further item-bound
checks fail before and pass after narrow UI corrections: old-session replies
cannot rebind a new wording dialog; null refusal bodies have a safe diagnostic;
accepted malformed write replies remain outcome-unknown/no-retry; CLI conversion
explicitly posts OAuth; advanced connection metadata cannot be silently discarded;
and a wording target leaving the view gets an explicit recovery refusal. The
production-client boundary suite now has 15 cases; the existing 9-case behavior
suite also passes. These are synthetic client controls, not real browser/native
qualification. Alternate registry review failed 1/2 quorum; UI review met 2/2 but
still has an explicit missing-connection repair-workflow deferral. Its independent
second look confirmed that gap. All 35 alternate-review items have individual
rulings:7 modified,18 rejected,10 deferred across those two source files. Full
persisted-state validation, bounded archive-recovery/lifecycle work, current full
pack/source-graph review and protected native broker gates remain open.
The expanded client test file itself met two-route whole-file quorum. Nine
item-bound adequacy controls fail before and pass after stronger assertions:
no-op Next and stale-decision paths can no longer pass without the expected page
transition or precise visible refusal; JSON authentication loss clears a populated
snapshot; and missing-connection tests exercise the actual caught click path.
Selected-case reports distinguish executed from available cases and report measured
mock fetches separately from unavailable real transport instrumentation. All 14
test-review items have individual rulings(9 modified, 5 rejected). These controlled
in-memory mutations do not qualify real browsers, sockets or backend releases;
final byte-bound validation and the new complete pack remain separate gates.
The following complete 164-command run executed every command on Windows/Node 22.16:
163 passed and one legacy adoption-test expectation failed, with all 481 captured
text/code/doc hashes unchanged. That failed run is preserved, never backfilled.
The old assertion expected exact missing-result reconstruction to throw, contrary
to the reviewed recovery contract. Its corrected case verifies original input,
intent/result hashes and timestamp, unchanged request/charge accounting, a still-
held physical reservation, and refusal to overwrite a partial result. The runtime
was not changed. The corrected test received independent whole-file quorum;
six item-bound controls fail before and pass after exact error-path matching,
preserved test/cleanup causes, inherited-selector refusal and exact conservative
charge assertions. Import-sentinel and read-only qualification investigations and
all four canonical cases pass. All 13 review items have rulings(6 modified, 7 rejected).
A fresh full pack is required on these bytes; none of this releases a real job,
qualifies the native broker or closes the separate production/source/platform gates.
Unknown admission/transmission still cannot clear a reservation or grant a resend;
full power-loss durability and the protected native coordinator remain open.

The operator now reports a first review-only offline gateway-side ownership/status
contract candidate and four passing synthetic tests. Its source has not yet been
inspected here. It is not deployed or wired before forwarding; authenticated
backend identity/physical-release attestation still
has no assigned implementation owner. Independent local recalculation of the three
latest existing synthetic answers found all three incorrect, despite HTTP/schema
success. No new model requests were made for that check. A semantic rejection gate
does not repair the model or qualify a code-review role. The protected native broker,
actual live qualification and release gates remain open, not attributed to an
unanswered authentication-policy choice.

15 October cross-store continuation (unreleased): a new explicit physical-release
adoption entry binds the local stage to the capacity manager's verified original
receipt. It preserves terminal outcomes, charges and raw results; a global-only
commit blocks local admission until the exact immutable local intent is adopted.
Ten synthetic controls passed, including an interrupted local save and restart.
A further failing-first near-full legacy-store probe exposed a release-headroom
gap; the same eleven-control suite then passed with unchanged source after the
correction. A fresh complete pack remains required. The canonical suite is in both
workflows; at that checkpoint the catalogue contained 163 commands, not a
163-suite pass. The later evidence-test registration above makes the current
selection 164; these historical observations are not pooled into a new pack.

Bob's later operational replies establish that the inspected gateway is issued-key
only, with no supported OAuth issuer/public PKCE client, no durable backend release
attestation and unknown backend build provenance. Idle scheduler slots cannot
reconstruct historical ownership or physical release. His future observer proposal
requires separate remote implementation approval; it is not deployed. Local
OAuth-default/explicit optional-key development does not activate the native route.
Other harnesses' additional failed attempts remain separate; their owner/budget
provenance is unreconciled. Current-source quorum and native broker, platform,
backend-lifecycle and correctness qualification remain open.

15 October accounting continuation (unreleased): a separate owner-host receipt
verifier and capacity reconciliation transition are being qualified offline.
They require an explicitly pinned Ed25519 host verification key and exact original
reservation/configuration binding, backend terminal/lease-release identities and
times. This is an internal host attestation, not a claimed BAB wire protocol or
permission to invent operator evidence. Original outcomes, attempt counts and
token charges remain intact. A copied verifier, gateway cancellation alone,
tampered/foreign receipt or absent pin refuses; no native policy is activated.
Synthetic tests do not qualify real signer custody, operator provenance, the
protected broker, OAuth login or a live worker. Bob's exact-job evidence and
supported authentication/status interface remain required for actual dispatch.

15 October follow-up: the operator confirmed the original gateway/session
association and gateway cancellation, but reported no durable backend physical-
release receipt or existing exact-job physical-release API. Those unavailable
historical facts are not synthesized from empty counters or restarted memory.
Future backend observation/reconciliation changes need separate owner approval.
The fixed current-source launch guard, schema-extraction and test-isolation
regressions pass in eleven focused canonical suites, including the eighteen-case
synthetic release suite. Nine extra companion controls also pass. The original
162-command pack reached 89 passes and six failures before its absolute deadline;
one suite was interrupted and 66 never started. Focused repairs do not replace
that incomplete whole-pack result. The fresh component/repair source review
timed out on both OAuth routes (quorum zero of two). No real holds were released,
no new BAB inference was admitted, and native qualification/activation stays open.

The owner approved a development-only protected service-key shadow route and at
most four new sequential synthetic code reviews, 1,024 completion tokens each,
180 seconds each, with no retries or release votes. This is a separate finite
authorization, not a renewal of expired jobs or automations. The default native
policy remains closed; installed 1.17.3 and cloud CLI OAuth routes are unchanged.

The development bridge now uses the same generation schema and existing
`momm-peer-review/3` quotation/semantic validator as CLI reviews, rather than the
narrow supplementary-task result contract. Strict whole-content parsing rejects
duplicate keys, unknown fields, unsupported types, prose/fences and truncation;
reasoning in the separate backend channel is not final review text. Structural
success remains advisory evidence, not verified finding accuracy or qualification.

The proposed supervised Windows worker separates the Tailscale socket address
from the pinned TLS identity, rechecks a protected regular single-link key file
and certificate digest, rejects redirects/proxies, binds exact request bytes and
uses a bounded non-streamed deadline. Synthetic checks reproduced Win32 path/FD
device-ID differences and an encoded credential reflection in headers; narrowed
repairs preserve positive file-index/ACL checks and withhold reflected metadata.
Mocks do not qualify real sockets, private-wrapper behavior or other platforms.

The shadow orchestration seam requires the existing governor supervisor and
global capacity manager, durable started/result records, a finite owner receipt
and exact operator reconciliation evidence. It never creates a fresh capacity
ledger to bypass a hold. A completed response retains the original physical
reservation until the separate release gate is satisfied. The old diagnostic
timeout remains recorded `uncertain_no_retry`; newer successes and idle counters
cannot reconcile it. No new BAB inference or real credential read is claimed.

The shadow host now passes an approval-identity/configuration-bound budget into
the existing capacity manager's writer lock. A real synthetic ledger admitted a
fifth request before this change despite the four-request approval. Scoped
reservations now retain immutable budget terms, recheck counters/time under the
lock and narrow existing limits to one outstanding request. Caller clock values,
restart or known-unsent settlement do not reset approval charges. No old ledger,
configuration or physical-release transition is changed. Receipt provenance and
protected host integration remain separate gates, not hash-equality claims.

The scoped transmission mark and terminal validation now also use module-owned
time under the lock. Actual same-test controls reproduced backdated transmission
metadata, stale-success acceptance, contradictory child evidence and an
over-ceiling duration; all four pass after narrowed repairs. Existing unscoped
clock behavior and old stored outcomes are preserved. The thirteen-case budget
suite measured 406 seconds locally and 426 seconds after the clock fix, so its
CI step is bounded to ten minutes;
hosted CI and the complete job's runtime remain unqualified. The latest component
review failed 1/2 quorum (Claude completed, Grok timed out), not a release gate.

The five new offline commands are registered in the catalogue and both
workflows. Current-source independent review, host/broker wiring, prior-request
reconciliation, live reviewer-quality qualification, the new full pack and
platform/release gates remain open. See the scoped development reference below.

Reference: [BAB shadow milestone](references/bumble-peer-shadow-1.18.md).

- **1.18 development in progress.** A separate branch implements persistent reviewer and
  connector settings, Bumbler Bees UI, Add/Edit/Remove/Undo, personal wording, scalable lists,
  conservative worker response validation and bounded offline admission. Credentialed live
  transport and complete review-pipeline integration are still unimplemented/unqualified;
  registered Bumblers have no release-quorum authority. Scope and remaining gates:
  [development record](references/release-1.18.0.md). No signed tag or installed default changed.
  The owned-baseline gate rechecks the original report seal, independent whole-piece quorum
  and current source bytes before releasing supplementary stage material. The draft OAuth
  handoff bounds the complete private frame, uses one-shot owned buffers and rechecks the
  trusted host's approval at release; revoked approval burns the frame. Synthetic regression
  tests also reject misplaced bearer padding and connector mutation during approval. All three
  component suites are registered in both workflows. These are offline components, not the
  completed native coordinator, protected approval broker, real OAuth login, TLS qualification
  or permission to dispatch. Bab remains disabled and Bumblers receive no quorum votes.
  A follow-up component review reproduced model/time mutation during approval, caller-clock
  expiry bypass, reentrant private release and malformed governor-direct scope. The governor's
  synthetic checks now cover those paths plus approval callbacks that overrun the deadline.
  The encoder uses its own wall/monotonic clocks, snapshots the selected model/options and
  claims the one-shot frame before host callbacks. Refusals wipe only owned mutable buffers;
  JavaScript strings and other runtime copies cannot be guaranteed erased. The new regression
  entry point is registered in both workflows. Fresh independent coverage and full native
  integration remain required; the earlier failed-quorum report remains historical evidence.
  **Archived 11 October direction, superseded by the current OAuth-only policy:**
  the following records historical development choices, not present permission.
  Historical owner direction, 11 October Dubai time: OAuth remains the primary/default choice,
  with an explicit optional API-key mode for supported reviewer/API connectors. This supersedes
  the earlier OAuth-only development direction; the earlier instruction remains history, not the
  current 1.18 plan. Saved remote profiles now retain that choice with OAuth as the legacy default.
  Editing it invalidates qualification; raw keys and automatic fallback are refused. CLI adapters
  still use account sessions: API credentials require separate qualified provider connectors,
  never shell arguments. The protected entry/store, exact connector/trust/disclosure/logging
  receipts and native transport remain required before activation. The remote guard stays closed;
  no installed protocol, default, qualified worker or release vote changed. Separately authorized
  hourly standalone diagnostics are not native integration or credential import.
  Scope construction now snapshots bounded own data fields rather than invoking
  caller array validation or serialization hooks. The canonical regression failed
  on the original source and now checks hook substitution, accessors, sparse rows,
  caller iteration and independent frozen copies. A synthetic dashboard form fixture
  now includes the actual OAuth-default selector; its Save/session assertions are
  unchanged. The original full pack remains 143/144, exit 1, on unchanged captured
  source; these follow-up repairs still require fresh source review and a full pack.
  The next scoped review reproduced sibling omissions-hook and budget-copy gaps.
  Task scope, omissions and budget now use one owned descriptor-capture rule; the
  ten-case canonical metadata regression failed six cases before repair and passes
  afterwards. It also preserves governor-supplied excerpt offsets and tests response
  refusal seams. Proxy traps are not an execution sandbox, and a frozen object is
  not proof of trusted origin. Both workflows and the catalogue include the suite;
  failed-quorum reviews and the original 143/144 pack remain separate history.
  A subsequent frozen Windows/Node 22.16 run passed 145/145 with all 150 captured
  source hashes unchanged. Newly authored probes then reproduced completion
  defaults and repeated grounding-tail copies outside that run's membership;
  the green run does not close those failures. The governor's private candidate
  passed the same probes before application. Both the response validator and
  public stage finish now require explicit host transport/finality evidence.
  Exact source offsets avoid rebuilding tails, preserving invalid-candidate versus
  overflow precedence and minority provenance. Ill-formed source text is refused
  before encoding at both entry points; intentional BOM tolerance retains original
  byte hashes. Synthetic caller fixtures explicitly declare their known completion
  rather than restoring runtime defaults. All four new commands are in both
  workflows and the catalogue. Actual source-bound after records pass locally;
  a new full pack, independent source quorum, platform and native qualification
  remain open. No installed policy or release changed.
  The subsequent Windows/Node 22.16 pack finished 147/149, exit 1, with all
  155 captured source hashes unchanged. Two registration mistakes failed the
  existing self-containment and plain-command checks. The stage probe now uses
  the skill-local fixture helper; fixed no-argument entry points run the same
  contract probe cases without changing their original test bytes. Neither
  guard was relaxed. The original failed run and older stage test hash remain
  private history; this packaging repair still needs verification and a new
  full run. Further raw-evidence and task-identity changes remain private
  candidates pending safe legacy-record recovery and independent review.
  Follow-up raw-evidence and task-identity probes reproduced BOM loss in the
  overflow projection, ill-formed task-text hash collisions and incomplete task
  acceptance. The development validator now preserves the original UTF-8 text,
  refuses malformed constructor strings and checks restored task structure and
  source hashes without claiming origin or permission. A private candidate first
  exposed legacy-result reconstruction failures; its narrowed companion rule
  permits only the exact historical BOM projection, retains original result and
  intent bytes, and changes no classification, count, original time, vote or
  physical release. Cross-version controls pass privately. Five synthetic
  before/after store controls cover tamper, corruption, idempotence, restart and
  an interrupted adoption. Current-source verification and independent review
  remain required; the original 147/149 failure is unchanged history. New tests
  are in both workflows with fixed entry points and byte-parity checks. There is
  no native activation, installation, release or additional live-test authority.
  The fresh Stage-only review completed with Claude MODIFY and Grok timeout;
  quorum remains 1/2. Nineteen findings/suggestions have explicit dispositions.
  Two warnings reproduced locally: a failed known-not-sent settlement permitted
  a later transmission mark, and closed denials consumed future output headroom.
  Sealed terminal evidence now prevents another send; one settled-state rule
  covers held-output sums and future serialization sizing. The same two probes
  failed before and pass after on actual development source, and both workflows
  run their byte-identical mirror. Admission recovery, atomic publication,
  diagnostic/concurrency questions and the other suggestions remain open.
  Current-source quorum, final verification and the new full pack are still gates.
  Additional actual write-fault probes reproduced missing-intent restart failure
  and partial bytes published under an immutable admission name. A separate
  development publication primitive writes and fsyncs complete temporary bytes
  before exclusive linking; its first actual test exposed a missing Windows
  linked-alias quarantine guard. An eight-control private candidate passes, but
  the public proposal remains unintegrated and under independent review. Its
  canonical test is registered in both workflows without hiding that failure.
  A private stage proposal adds read-only unresolved-admission metadata rather
  than recreating history or permitting sends. Bounded retirement, application,
  current-source peer quorum and the new full pack remain open. File fsync and
  exclusive visibility are not a Windows power-loss durability guarantee.
  A separate public read-only admission budget draft now fixes proposed limits
  for bounded parsing, files/bytes/attempts/output and a 30-second monotonic
  inspection deadline. It neither copies/adopts the private proposal nor adds
  a reader or recovery transition. Absolute runtime still needs an inspected
  worker/parent containment path; inter-read clock checks are not proof against
  a hung filesystem. Synthetic no-effect/canary/concurrency controls, fresh
  independent source review and every application/native gate remain open.
  See `references/admission-readonly-budget-draft.md`; none of its proposed
  numbers is measured readiness or authority to inspect a real store.
  The separate publication library now has two actual source-bound material
  before/after pairs: post-link faults retain explicit publication uncertainty
  and refuse resend; a mocked unusable file index refuses publication. The
  original eight-control test revision is retained; a new explicit diagnostic
  revision passes eight controls on the actual library, and its byte-identical
  two-case material mirror is canonical in both workflows. Root link/orphan
  inspection closes the reproduced Windows quarantine omission. This library
  is not yet called by the stage. Ten original review items, fresh independent
  source quorum, name-alias/retirement questions, stage integration and the full
  current pack remain open; installed 1.17.3 and the native gate are unchanged.
  Three further same-test failures reproduced a temporary final-name collision,
  misleading uncertainty for an already-existing final, and close-after-side-effect
  error masking. The development library now reserves temporary final names,
  refuses observed existing names before attempting publication, and never retries
  an uncertain descriptor close. Unknown post-link outcomes and retained temporary
  originals still quarantine the store and grant no resend. The four-control mirror
  is canonical in both workflows. Mutable stage saves must use a distinct caller
  path; the publication library remains unintegrated, and orphan retirement,
  current-source independent quorum, native qualification and the full pack are open.
  The caller-clock follow-up now has a seven-case canonical regression: the same
  test failed three cases before repair and passes after it. Handoff creation and
  release approval receive module-owned time; caller metadata cannot simulate or
  extend expiry. Malformed take requests burn the frame with a separate diagnostic.
  The original expiry fixture now waits for a real deadline rather than advancing
  a caller value. Both workflows and the catalogue include the added suite. These
  are offline custody checks, not current whole-source review, native activation,
  a fresh full-pack result or independent platform qualification.
  The first pure OAuth contract module validates HTTPS issuer/resource metadata, explicit public
  client/S256 support, loopback callback binding, bounded PKCE windows, state/issuer checks,
  one-time in-memory code handling and token scope/lifetime envelopes. Synthetic positive and
  refusal checks pass with no network or real credentials. This is not trusted owner approval,
  durable auth recovery, browser/socket qualification or protected token persistence; those
  integration layers remain open. The new suite is in both CI workflows and the catalogue.
  Public OAuth profile discovery now keeps advertised capability, owner pins and real login
  separate. The closed custom profile has explicit unsupported/proposed/supported states;
  issuer/resource/client/scopes, epoch, raw bytes and loopback rules must match separate pins.
  Neither matching pins nor metadata grants login, worker qualification or votes. RFC discovery
  path and getter-before-evaluation regressions have actual before/after records; network/TLS
  discovery remains unqualified and disabled in the native pipeline.
  The advertised loopback rules now accept an explicit nonempty IPv4/IPv6 literal subset,
  rejecting duplicates, empty lists, unknown/mapped hosts and wildcard names. The same canonical
  test failed before and passed after this repair. An owned, matching raw-byte/pin assessment
  can prepare a callback decision only within that advertised subset and a finite port range;
  copied/untrusted assessments and accessor options refuse. This is a pure selection decision,
  not a verified socket, browser login or owner approval. The actual listener and exact
  host/port/path/state/issuer execution tests remain part of the native integration gate.
  Later local components now include a metadata-only immutable OAuth operation journal,
  a generated-callback IPv4/IPv6 receiver and measured request-schema/UTF-8 budget preparation.
  The journal stores no code, verifier or token and quarantines ambiguous original operations;
  synthetic duplicate-key and refresh-reference regressions have failing-before/passing-after
  records. The receiver passed 31 localhost checks; a real idle socket reproduced premature
  outcome publication, then the identical test passed after awaiting the native close callback.
  This is not OS process containment, human login, TLS/issuer qualification or a wired broker.
  The request preflight bounds its encoded body and a prospective public handoff frame;
  actual private-envelope measurement and source-to-driver integration remain open.
  Original admission now persists its local identity and immutable request/time/bindings before
  the global reservation call. A real post-commit fault failed the canonical regression before
  this repair; the same suite passed afterwards, including exact restart/idempotence, absent-global
  quarantine and conflicting-transmission holds. Recovery grants no send permit or physical release
  and preserves original token charges. Broader storage-headroom, incomplete-intent/write-fault
  controls and current-source peer review remain required. Four new suites are registered in both
  workflows and the catalogue, without relaxing existing gates; hosted execution is still absent.
  A frozen local Windows/Node 22.16 checkpoint passed 132/132 with exit 0 and all 126 captured
  changed-file hashes unchanged. It predates the subset repair and does not replace its tests,
  independent review, Unix execution or live qualification. Separate actual offline probes
  reproduced a post-global-commit admission orphan and task context accepted above the parent
  handoff byte cap. The later admission repair above has canonical before/after evidence;
  complete private-handoff coupling, broader admission faults and storage-headroom proof remain open.
  A later real near-ceiling test measured a 3,999,984-byte admitted stage and then
  failed to retain its known-unsent terminal state. The same test passes after admission
  sizes an upper-bound future representation, including terminal/transmission digests,
  plan terminal events, audit-negative IDs and bounded investigation keys. A small-task
  positive control passes. This closes that local sizing boundary only, not a power-loss
  guarantee or owner-global capacity-file headroom. The new fifth suite is registered;
  current full-pack, independent source coverage and broader write-fault tests remain gates.
  Later same-test source-bound before/after checks repair three additional invariants:
  OAuth vault digests reject arrays/objects before coercion; planner resource/IP caps
  are independent; cumulative accounting refuses unsafe totals before mutation and
  leaves a restorable prior state. The new pure regression is registered in both
  workflows and the catalogue. A 137/137 Windows/Node 22.16 checkpoint passed before
  these three fixes, with 134 captured hashes unchanged; it is historical, not a
  current 138-command result, and excludes the newer unconnected baseline/handoff drafts.
  An internal owner-authorized OAuth vault now persists only encrypted access material outside
  project source, using the existing supervised Windows DPAPI primitive. Default denial happens
  before token getters or filesystem/backend access. Scope/epoch entropy, restart, expiry,
  local revocation and callback-result confinement are exercised with generated synthetic
  tokens. A named fake protector, invalid reference lookup and late callback were reproduced
  before correction. Client identifiers are opaque data, separate from endpoint/worker IDs.
  This is not a browser client, refresh/rotation service or durable auth-operation journal;
  the host still must verify owner policy/trust/disclosure/logging receipts and use the existing
  supervised transport. It cannot contain arbitrary JavaScript or authenticate a token itself.
  Mac/Linux qualified storage and live node/issuer checks remain open; no plaintext fallback,
  CLI session copying, installed-policy change or API-key activation occurred. The three new
  suites are registered in both workflows and the catalogue. The draft editor no longer offers
  an API-key field; it explains OAuth and its still-unconnected/unqualified state.
  A later governor-authored synthetic regression reproduced mutable/cloneable OAuth flow
  identity and exposed verifier material. Owned immutable descriptors and private consumed
  state now refuse copied contracts/flows, require issuer response binding for the shared
  callback, and validate bearer syntax. Before/after records are retained. This protects
  in-memory preparation only: restart invalidates flows, and no durable authorization,
  protected broker, browser login or live node qualification is implied.
  Pure native-envelope regression now preserves both task and attempt identities in success,
  late and withheld results. Model-name data permits qualified slash names without loosening
  task/attempt identity grammar. Real failing-before records precede the change; the dedicated
  canonical producer/consumer tests and existing envelope controls require fresh verification.
  No native transport was activated and no worker gained a quorum vote.
  10 October qualification foundation: governor-adjudicated fixture records bind worker,
  endpoint, connector, model lineage, adapter, role/version, schema, fixture frame, trust and
  configuration/credential epochs. Finite expiry and invalidation are tested offline; no live
  Bumbler is thereby qualified. New hardening, client, endpoint and qualification tests are
  included in the canonical CI catalogue. Native orchestration, live qualification and release
  verification remain open.
  A new owner-private append-only fixture journal retains burns, all admitted attempts and
  unknown outcomes across restarts. Qualification has a journal-bound entry point that refuses
  fabricated attempts and diagnostic reuse, and verifies the original journal checkpoint.
  These filesystem/qualification tests use synthetic observations and no model calls; live
  dispatch, task execution, secure storage and full-pipeline evidence remain open.
  Later 10 October work adds sealed-baseline-first supplementary-stage storage, precommitted
  scoped tasks/negative auditing, worst-case output reservations, immutable original responses,
  minority-candidate provenance and a governor investigation cap. A separate global capacity
  ledger shares reservations across runs and endpoint aliases, retaining unknown outcomes and
  token charges. These are tested synthetic components, not measured hardware throughput.
  Recovery hardening now checks global terminal preconditions before immutable result writes,
  preserves a late response's original transport while classifying its payload as stale,
  and compensates a failed stage admission only when stored state proves it never committed
  or transmitted. Charged tokens and original admissions remain recorded. Offline fault
  injection is not power-loss recovery certification; ambiguous cross-store outcomes stay held.
  A later local packet adds immutable governor-authored terminal intent before result/global/stage
  writes. Recovery reconstructs the original classification and accounting from the bound task,
  result digest, retained bytes and original time; only an absent or identical global terminal may
  be adopted, with no new inference. Transmitted reservations remain held and no release votes are
  granted. Missing legacy intent, conflicting records and incomplete writes still refuse; this is
  bounded local adoption, not full reserve/transmission crash recovery or backend release proof.
  Transmission marking now precommits a private immutable intent with task/attempt, baseline,
  qualification, capacity identity and original time before advancing either store. A recovered
  mark cannot authorize another send or release a hold; absent/conflicting intent remains
  unresolved. Capacity-state v2 retains the original transmission time; v1 records are refused
  without an invented migration timestamp or cleared reservation. The new fault/restart suite
  is in both workflows with the unchanged five-minute per-script allowance. A real canonical
  failing-before/passing-after pair covers one stage-write fault; full controls, runtime and
  independent source review remain required before calling this development repair complete.
  A dedicated canonical adoption suite covers repeated known-unsent reconciliation, original
  candidate/time/accounting across restart, changed caller inputs, conflicting global terminals,
  altered result/intent bytes, missing/incomplete intent and bounded overflow retention. Both CI
  workflows include it without changing the existing quorum or deadline gates.
  The two canonical write-fault tests reproduced the original gaps before this change. Additional
  negative/restart/idempotence checks, fresh independent review and the final pack remain gates;
  this development note is not a completion or release claim.
  Restored planner counts now replay their original admission/terminal/retirement events:
  task identity, audit negatives, releases and byte/candidate accounting must agree. This is
  snapshot self-consistency, not proof of worker execution or cryptographic journal provenance.
  The qualification regression also has a positive digest control and a test-local mutation
  check, so rejecting every forged record cannot masquerade as testing each invariant.
  The dispatcher now reaches an explicit native gate only after original-report persistence;
  that gate remains closed and does not read credentials or dispatch workers. Its live execution
  driver and documented remote-release verification remain open. Later component work binds
  stage reservations to the owner-global capacity map; this is not live orchestration.
  An unaccepted private-LAN credential-policy proposal and gated protected-store interface are
  separate from the installed OAuth-only protocol. Windows synthetic DPAPI roundtrip tests use
  the existing supervisor and no real credential; macOS/Linux backends and actual credential
  qualification are still open. No policy, installed default or signed release was changed.
  Offline boundary probes also reproduced malformed/duplicate HTTP envelopes, invalid deadline
  admission, original-byte hash loss on a UTF-8 BOM and vacuous negative auditing. Trusted
  parsing now refuses those envelope failures, hashes original received bytes and keeps empty
  audit frames unresolved. These checks are in the canonical suites; this is not socket or
  credential qualification. The original frozen pack remains 117/118, with its bare-Git test
  launch failure retained separately from the trusted-resolver correction and later reruns.
  Baseline selection exclusions/revision are now retained in the sealed report. Supplementary
  failures cannot suppress it and expose unknown outcomes, not invented zero remote activity.
  Controlled dispatcher/seam regressions are recorded; full review closure remains open.
  Physical-retirement tests now isolate an empty retired group and an unretired positive
  control; a private-copy guard-removal check proves the canonical test detects that omission.
  Five further actual before failures cover registry creation through a linked parent,
  non-hex archive metadata, order-dependent capacity identity, unknown capacity fields and
  known-not-sent/valid-payload contradictions. The same tests pass after precreation checks,
  closed digest/configuration validation and canonical identity-map binding. These are local
  development corrections, not credential qualification. Changed development capacity hashes
  invalidate previously bound stage/qualification records; they are never silently rebound.
  Both new test files are in the canonical CI catalogue. Fresh source review and a new full
  pack remain required; the original 117/118 result and all earlier open obligations stand.
  A later frozen Windows/Node 22.16 checkpoint passed 120/120, exit 0, with unchanged
  source. Its source review met quorum on 10/11 pieces, not the full scope. Subsequent
  reproduced boundary fixes retain dialog-view revisions across refreshes, clamp shrinking
  pages, resolve failed session notifications and invalidate rejected capabilities. Pure
  worker-envelope/transport checks withhold decoded marker reflection and unexpected
  authority fields. Qualification accepts absent results only on failed/unvalidated attempts,
  with closed status names; planning refuses invalid restored outcomes and stops investigation
  after overflow. Never-sent local slots release without a remote-release claim. Twenty new
  synthetic cases and existing targeted tests pass; both new suites are wired into CI.
  These changes postdate the 120/120 checkpoint and still require new whole-source review,
  the full pack and disposition closure. Live policy, workers and publication remain closed.

- **Now: 1.17.4 setup stabilization, publication pending.** Issue #57 exposed transient launch
  feedback, hidden shared-account caveats and poor version-timeout recovery. The candidate keeps
  tab-local fixed-field action receipts, separates launch acceptance from unobserved completion,
  provides safe command copying and discovery retry, and retains explicit synthetic verification.
  It does not add/remove reviewers or handle browser authentication. Acceptance and limits:
  [gate record](references/gates-1.17.4.md). Broader reviewer management belongs to 1.18.
  9 October local follow-up (not released): the Setup Center adds a sticky, denominator-labelled
  live-verification percentage, an explicit Update all available CLIs action, an in-page exact-command
  confirmation and a one-click walkthrough. The batch path shares single-action receipts, preserves
  previous verification on refused launches, avoids raw diagnostic text, and stops on unknown launch
  or version-change outcomes. Synthetic browser/HTTP checks are not proof of actual OAuth completion
  or native terminal visibility. These working-tree changes invalidate the prior candidate seal;
  a fresh final-source review, seal and release gates remain required.
- **1.17.3 released.** A patch for the installer and the updater: a harness command that took more
  than five seconds to answer `--version` was reported as not installed, and an update stopped.
  Reviews themselves were not affected:
  [gate record, finding and release closure](references/gates-1.17.3.md). Exact-main CI, signed
  checkpoint, six hosted lifecycle cells and signed stable publication passed.
- **1.17.2 released.** A patch for the suite pack and two self-tests, which failed when
  `MOMM_EVIDENCE_HOME` was set (an independent tester got 74 of 97 on 1.17.1). Reviews themselves were
  not affected: [gate record, finding and release closure](references/gates-1.17.2.md). Exact-main CI,
  signed checkpoint, six hosted lifecycle cells and signed stable publication passed. No independent
  tester ran the sealed candidate before release.
- **1.17.1 released.** Copilot reviews work again on recent Copilot CLI versions (new events, fenced
  and narrated answers), a CLI too old for its model is shown at preflight, and twenty reliability
  improvements make failures explain themselves: [plan](references/plan-1.17.1.md),
  [gate record, findings and release closure](references/gates-1.17.1.md). Exact-main CI, signed
  checkpoint, six hosted lifecycle cells and signed stable publication passed. No independent tester
  ran the sealed candidate before release; Unix evidence is hosted CI and the drills.
- **1.17 released.** The reviewed plan is
  [references/plan-1.17.md](references/plan-1.17.md); its leading theme is role-preserving review.
  Exact-main CI, signed checkpoint, six hosted lifecycle cells including interrupted recovery,
  and signed stable publication passed. Scope and known limits remain in the
  [gate evidence record](references/gates-1.17.md), including hosted-only Unix evidence and saved-report storage refusals.
- **1.16.1 (released).** Closed the holes 1.16.0 documented, proved the lifecycle 1.16.0 claimed and
  made reruns auditable. Charter, scope, non-goals and gates:
  [references/plan-1.16.1.md](references/plan-1.16.1.md).
- What 1.16.1 had to ship before it could tag: media type from bytes; capability expiry visible and manual;
  completion receipts for committed-range reviews; a per-piece attempt ledger with a closed set of
  outcomes; "installed somewhere" separated from "the version this harness loads"
  (`--doctor --versions` and conflict refusal; broader selection interfaces stay in 1.17); named executable-shadowing regressions; install, upgrade, rollback and re-upgrade
  drills on real machines with a published OS by Node table.
- Not in 1.16.1: new reviewer families, automatic updates by default, a dashboard redesign, new
  generation modalities, `--early-exit`, `--split auto`, ledger-learned caps, adaptive timeouts,
  any change to the containment model (so Grok media stays `missing_flag`).
- **Later:** the proposals under "Planned" below, each still opt-in and fail-closed.
- Ideas that are not in the release being built, with origin, reason and "worth doing when",
  including what was refused and why: [references/ideas-register.md](references/ideas-register.md).
- Deferred 1.16.0 findings are listed by name, with what became of each:
  [references/deferred-from-1.16.0.md](references/deferred-from-1.16.0.md).

## 1.16.1 implementation checkpoint

Scope-audit closure: update-clock failures clear the previous result; scorecard
exports create a private destination or refuse an existing non-private one,
including Windows DACL and forced companion-file checks. No existing permissions
are repaired. A dedicated current acceptance guide replaces historical test plans
for this candidate, with invalid-output retry and explicit ledger-ticket tests.
Native synthetic regressions are in [scripts/scope-closure.test.mjs](scripts/scope-closure.test.mjs). These fixes
do not close the separate signed lifecycle, whole-source or live-image gates.

21 September implementation checkpoint (not a release): the 1.16.1 candidate adds byte-based
media checks, seven-day successful-probe expiry, immutable attempt files, cumulative coverage
audits, a governor-selected test runner producing verification records, failed-attempt accounting,
installation completion checks and fail-closed PATH resolution. These changes require final
regression and peer review. Native lifecycle, signed-artifact and live-image gates remain open:
[gate record](references/gates-1.16.1.md), [release notes](references/release-1.16.1.md).

The follow-up review reproduced quota false positives from echoed source and duplicate raw
diagnostics in retry history. The candidate now classifies quota from explicit provider
diagnostics and keeps accounting-only attempt summaries. Evidence validation refuses missing
attempt identifiers and malformed strict policies. Governor-authored installation regressions
also exposed missing SKILL.md and unreadable discovery paths being mistaken for a completed
upgrade; both now prevent completion. Failing-before/passing-after observations are retained
privately. These repairs still require completed review dispositions and a final source-bound
gate; they are not a release or an update to the owner's installed skill.

The next full-draft review completed with quorum on seven of nine pieces, not a
passing release gate. Reproduction tests exposed an inconsistent split-quorum
summary, unbounded waiting on an idle input pipe, a 200-vs-2000-file check limit,
and scorecard/export edge cases. The follow-up keeps all quorum summaries tied
to the actual gate, bounds stdin, aligns range-check limits (committed-range checks accept up to
2,000 source files, `MAX_RANGE_SOURCE_FILES`; working-tree snapshots keep 200), exports only the
latest identifiable ruling, withholds scores when severity calibration is unknown,
and refuses existing companion files or broad POSIX outputs before writing.
Unreadable tracked source now fails the hygiene check. Historical pre-release status:
these candidate fixes still required new tests, final-source peer coverage and native
lifecycle gates. Those release gates are now closed in the linked 1.17 gate evidence
record. Local tests alone never authorize a tag, installed-skill update or public release.

## 1.17 (released; built from its reviewed plan)

**Leading theme: role-preserving review.** One writer, a harsher bench: versioned reviewer roles
separate from routes, typed claims (`DEFECT`, `RISK`, `QUESTION`, `IDEA`, `NOISE`) beside severity,
opt-in cover of a failed role by another allowed route (labelled as a cover, never a quorum trick,
never around authentication or quota), a narrow second look only on disagreement, and pairings chosen
from measured evidence. Staging, deferred parts, refusals and the acceptance tests to write first:
[references/ideas-register.md, "1.17 design candidate: role-preserving review"](references/ideas-register.md#117-design-candidate-role-preserving-review).

**Second theme: loophole-aware critical review.** A lens for rules met to the letter but defeated in
purpose (letter against spirit, relabelling, stale rules, permitted steps that chain into a forbidden
state), used by the adversary role on reviewed work and turned on MOMM's own gates, each named
loophole paired with a counter-measure labelled for whether it closes, narrows or only documents it:
[references/ideas-register.md, "1.17 design candidate: loophole-aware critical review"](references/ideas-register.md#117-design-candidate-loophole-aware-critical-review).

**Third theme: guided image generation** ([plan E](references/plan-1.17.md)). The governor acts as art
director: an intent checklist the user confirms, one consented round at a time through
`generation-rounds.mjs`, a blind critique saved before the makers are revealed, notes that reach each
maker only about its own picture, and a separately consented combine round. The rounds command and its
fake-runner tests exist on a work-package branch; the second live pilot waits for the owner (D7).

Other possible themes, each opt-in and fail-closed: `--early-exit` after quorum (needs in-flight
cancellation in `runProcess`); `--split auto` only after five live runs above 100 KB with at most
10% coverage loss; ledger-derived route caps and a higher `--jobs` ceiling; optional
`--cross-check` for `verify_first` findings; an opt-in global ledger index (links and counts, no
telemetry merge); a persona field on dispositions. A staged-files-only read grant so Grok can
receive media is a 1.17 design review, not a patch.

## Released

- **1.17.0**, 3 October 2026, tag `momm-1.17.0`: role-preserving review, typed claims, role cover and
  second looks, POSIX executable containment, Codex/Grok review isolation, command-bound capabilities,
  and private original-run diagnostics. Six hosted Windows/macOS/Linux Node 18/24 lifecycle cells
  passed 13 steps each, including interrupted-upgrade recovery from 1.16.1 and 1.16.0.
  Record: [references/release-1.17.0.md](references/release-1.17.0.md).
- **1.16.1**, 28 September 2026, tag `momm-1.16.1`: media type from bytes, visible capability expiry,
  completion receipts for committed-range reviews, a per-piece attempt ledger, installation
  inventory, fail-closed executable resolution on Windows, Grok isolation and partial Codex
  isolation; install, upgrade and rollback proven by signed drills on hosted Windows, macOS and Linux
  runners. Record: [references/release-1.16.1.md](references/release-1.16.1.md).
- **1.16.0**, 19 September 2026, tag `momm-1.16.0`: cost accounting, reviewer ratings, trusted
  guidance, `--split` with per-piece quorum, an update clock that stays off unless the owner turns
  it on, a modality registry with capability-aware routing, Windows hardening, opt-in
  `--retry-invalid`. Record: [references/release-1.16.0.md](references/release-1.16.0.md).
  Known limits carried into 1.16.1: media types are checked by filename extension only; Grok media
  routes as `missing_flag`; quorum in the self-review was reached cumulatively across reruns;
  install, upgrade and rollback were proven by the release workflow's isolated drill, not on real
  machines; a first install stops to ask for the `gitsign` verifier.
- **1.15.1** and **1.15.0**, 13 September 2026: explicit signed updates, receipts, the version
  archive. Records: [references/release-1.15.1.md](references/release-1.15.1.md), [references/release-1.15.0.md](references/release-1.15.0.md).
- Earlier versions: "Shipped" below and the [version history](https://marroccofella.github.io/skills/momm/releases/).

## Planned — later work

Observations in this section date from 1.15 testing; that work shipped in 1.15.0 and 1.15.1.
The proposals themselves are still open.

### Stronger process containment

Since 1.15 MOMM owns ordinary POSIX descendant groups and tests nested cancellation.
Independent OS job/cgroup containment remains separate future work; do not claim
group signalling contains arbitrary detached processes or survives every crash.

### Route failures are product bugs, not vocabulary

The initial September 4 prompt-size hypothesis is unproven. The September 13
maintainer knowledge base reports headless tool-permission denials and a small,
single-artifact A/B trial: 3/4 replies with the old prompt and 4/4 with explicit
instructions that the prompt file is the entire input. Those counts are attributed
to the maintainer's table; it does not link the raw eight-run evidence.
A probe during 1.15 testing also reproduced an empty response on just 714 bytes of synthetic
input, so size alone is not an adequate explanation. MOMM now tells the
route not to search other files or run commands, while retaining plan/sandbox
controls. Prompt instructions are not filesystem isolation. Repeated probes and
representative real-source reviews remain required before claiming reliability;
empty, invalid or timed-out replies still fail closed.

The follow-up on that same 714-byte source produced two valid clean
reviews with the amended prompt; a 736-byte negative control produced a valid
defect report identifying the seeded exclusive-bound error. These local synthetic
controls exercise the real dispatcher and account route, not every provider/model
or representative large source. No permission flag was relaxed.

Release-fix regressions also cover color-forced Git diffs, realpath entrypoints
through directory aliases, failed alias cleanup, repeated child errors, Windows
tree-kill failure/budget policy, literal CRLF excerpt boundaries, saved diagnostic
redaction, native update flags and malformed dashboard maintenance responses.
An account card retains failed evidence while offering an explicit retry after
login. Public source and Pages remain unchanged until the release gates pass.

31 of 120 sealed runs lost at least one route to a timeout, and antigravity
returned invalid_output on every 2026-09-04 run. The status vocabulary keeps
the ledger honest, but the page and the terminal now say plainly how many
routes did not review. Next: per-route adaptive budgets from the ledger's
own p90 (grok and codex already get headroom), and an antigravity adapter
fix once the 1.14.0 invalid_output diagnostics show the failure class.

### Second-reviewer cross-check for verify-first findings

`verify_first` (shipped 1.10.0) flags single-source findings from
low-precision routes. Next step: an optional pass that asks one *high*
-precision route to confirm or refute just that finding before it reaches the
governor. Keeps the reproduction gate; reduces governor time spent on
hallucinated findings. Opt-in flag (`--cross-check`), never silent.

### Global cross-project ledger

Ledgers are per-project silos by design (telemetry stays beside its repo),
but the owner experience fragments: the demo review lives in demo/, the game
reviews in Willy/, and nothing lists them together. Add an opt-in aggregator
(`ledger.mjs --global`) that reads a small local registry of known
`.ensemble_reviews` roots (appended on each run, home-directory dotfile),
renders one combined page with per-project sections, and never copies
telemetry between projects — links and counts only. Registry is hash-free
paths on the owner's own machine; the aggregate page carries the same
private-by-default posture.

### Persona effectiveness measurement

Dispositions now record reviewer; they should also record the **persona** the
reviewer wore for that run, so `--stats` can answer "did copilot=verifier
actually raise copilot's precision?" — the tuned defaults (1.10.0) were set
from pre-persona data and need their own A/B evidence. One added field per
disposition line; ledger table gains a persona column when present.

## Shipped (do not re-propose)

- **1.14.1** — second page critique: FAQ answers rendered visibly (CI answer corrected: no token path, so headless runners need a CLI session or run pre-push with --tier quick); ANSI/OSC sequences stripped before the reviewer JSON parse (self-test); routes.md Markdown table beside the HTML table; footer ends on the licence. Declined again: auto-executing reviewer repro snippets; the word automated for the gate.

- **1.14.0** — response to external critique (2026-09-04): prose
  corroboration by shared quotation (a finding with no line_range merges
  with another reviewer's finding that shares six normalized words; the
  manuscript specimen goes from 26 raw / 0 corroborated to 10 defects / 9
  corroborated, agreement 0.90; four self-tests); `--tier quick|deep`
  presets (quick = copilot+antigravity, 60 s; deep = pool + quorum 2;
  explicit flags always win); `invalid_output` now records the failure
  class, byte counts and a sanitized 200-char sample; token-prefix redaction
  extended (gho_/ghu_/ghs_/github_pat_/AKIA/bare sk-) with a template-string
  survival test; `--stats` and the report's insights call the metric what
  it is — the governor's acceptance rate, not ground-truth precision; the
  live UI ends with material findings, anchors, the reviewer's reproduction
  idea and the routes that did not review; `install.mjs` requires an
  explicit `--target`. Closes the prose-artifact correlation and the
  antigravity diagnostics items.

- **1.13.0** — lineage reconciliation: merged the published 1.10.0–1.10.2
  Setup Center line into the installed 1.11–1.12.0 line (kept the single-file
  dispatcher and monolithic Setup Center; took myrepo 1.3.1 and myskills
  1.1.0; unpublished 1.12.1 candidate preserved on branch
  candidate/momm-1.12.1). Fixes from MOMM reviewing MOMM
  (rev_20260904131435_mf6w, reproduced before fixing, regression self-tests
  added): Setup Center `supervise()` misreported timeouts (CRITICAL,
  codex+copilot); ledger read-aloud stale-event reset (WARNING, codex);
  myskills drive-specific path redaction (codex); Setup Center self-test now
  fails on provider/dispatcher modality drift; ledger pre-indexes
  dispositions by run_id. Public page rebuilt with a consented narrated
  walkthrough, ledger-derived charts, and a manuscript peer-review specimen
  under `.reviewrules` journal guidelines (rev_20260904131823_wvxh); public
  evidence export regenerated by `export-public-evidence.mjs`. Also ships the
  ledger accounting reconciliation below.
- **1.13.0 ledger accounting** — Observed 2026-09-04 on a real ledger: the headline said 123 triaged
suggestions while the reviewer table summed to 116, because seven `deferred`
rows were counted in the headline and silently dropped from the table. Fix:
every parseable disposition row now lands in exactly one bucket — applied,
rejected, deferred, other — with an `unattributed` line for rows lacking a
reviewer and a total row that must equal the file's row count (the panel
flags itself if it does not). Same treatment in the dispatcher's `--stats`.
Precision is unchanged (applied / adjudicated) and deferred rows never move
it. A second table separates reviewer findings from execution reliability:
completed / dispatched, completion rate, timeouts, other failures, median
findings per review and severity-weighted findings per review (sealed
reports only; CRITICAL 3, WARNING 2, NITPICK 1), and utility = severity-
weighted applied suggestions / completed reviews. Utility weights a
suggestion at 1 unless its disposition carries the new optional
`finding_id` field, so precision alone can no longer flatter a route that
rarely completes (codex: 100% precision, timeouts on every 2026-09-04 run).
Self-tests: ledger +6, dispatcher +1. Protocol note added to SKILL.md that
dispositions belong beside the review log the dispatcher wrote.

- **1.12.0** — multimedia review, core: `MODALITY_SUPPORT` matrix (evidence-
  verified per route: codex text+image via native `codex exec -i`; claude
  text+image+pdf via tool-read with `--add-dir`; gemini
  text+image+pdf+audio+video via `@file` prompt references;
  antigravity/copilot/grok text-only until verified); repeatable
  `--attach <file>` staging copies with JPEG APP1/APP2 and PNG
  tEXt/zTXt/iTXt/eXIf/tIME metadata stripped locally (zero-dep, self-tested
  on synthetic buffers); per-modality reject-don't-truncate size caps; routes
  missing an attached modality fail closed as `unsupported` before spawning;
  attachments recorded in dispatch events and reports as name/modality/
  bytes/sha256 only; optional additive `region` [x,y,w,h] field on findings;
  preflight reports per-route modalities; Setup Center modality row per
  provider card. Also: explicit `--timeout` now honored above the 360s agent
  cap (the clamp only bounds auto-scaled budgets), closing the 2026-08-23
  open item. Self-tests: dispatcher 44, setup-ui 18.
- **1.11.1** — ledger honesty fixes: a run with zero completed external
  reviews now wears an explicit "no verdict — 0/N completed" badge instead of
  a "0 findings" label that masqueraded as a clean pass (immediately exposed
  two failed 2026-08-19 release gates that had passed unnoticed); sealed
  reports list their non-success routes ("Routes without a review: …");
  reviewer track-record table rendered at the top of the ledger (same math as
  --stats); verify-first flags shown on findings; workspace-scope note in the
  header.
- **1.11.0** — ledger read-aloud, baseline tier: per-run "Read aloud" control
  in ledger.html driven by browser `speechSynthesis` (local, zero
  dependencies, disabled gracefully when unsupported). Narration is composed
  by `narrationFor()` from structured closed-vocabulary fields only — run
  label/id, governor, reviewer statuses, verdict split, severity counts,
  verify-first count, disposition tallies — never reviewer prose or artifact
  content (enforced by a sentinel self-test). Toggle semantics (click to
  speak, click to stop), `aria-pressed` state, 6 ledger self-tests
  (`ledger.mjs --self-test`). Verified live in-browser: 25 runs, speak/stop
  state transitions confirmed.
- **1.10.0** — per-agent tuned default personas (codex=surgeon,
  claude=architect, gemini=fresheyes, antigravity=adversary, copilot=verifier,
  grok=innovator; `none` to disable); ledger-derived
  `insights.reviewer_track_record` + `investigation_order`; `verify_first`
  flag; `--stats` table; Setup Center codex/gemini provider cards + gemini
  governor option; six-route readiness probe; connectivity timeout unified at
  240s (named constant, budget documented); dispatcher-grade process-tree
  containment in the Setup Center's child runners; self-tests 38 + 17.
- **1.9.x** — Setup Center (guided OAuth onboarding, quick setup, maintenance
  panel); versioned skills repo checks; update awareness.

## Open items
- The running Setup Center instance must be relaunched after upgrades; old
  processes serve stale UI (observed live on 1.9.x → 1.10.0).
- Explicit timeout overrides are already honored (see 1.12.0 above); provider
  completion reliability remains a separate open item, not an unimplemented cap fix.

## Parked ideas (small, fun, or unproven)

- Demo flourish from grok's innovator persona (run `rev_20260823211631_18kv`):
  a `SOUND 110*I` variant of `demo/count_to_ten.bas` so the program audibly
  counts — a natural read-aloud sibling if a showpiece demo is ever wanted.
- `momm stats` persona/precision trends over time (needs the persona field in
  dispositions first).

## Alignment rules of thumb

1. Additive report fields only; `momm-report/1` consumers must never break.
2. Anything that speaks, uploads, or publishes defaults to OFF and local.
3. Every reviewer-facing prompt change ships with a negative control run
   (trivially-correct input must still yield zero findings).
4. Update this file in the same commit as the feature it describes.
5. "Current" is decided by `versions.json` and its `release-<version>.md`. A sentence written
   before a signed tag goes under HISTORICAL when the tag exists; it is never left live.

## HISTORICAL: written before the signed tags (pre-1.16.0 and pre-1.15.1)

> Everything below this line was written while the version it describes was still a candidate.
> It is kept as the design record and is **not** a statement about today. Phrases such as
> "publication still needs", "still owed before release", "do not call this candidate released"
> and "the candidate" were true on their dates and are no longer live: 1.15.0 and 1.15.1 were
> released on 13 September 2026 and 1.16.0 on 19 September 2026, each as a signed tag.

### 1.16.0 — measured, rated, guided, split, clock-driven, modality-aware (design record, pre-release wording)

Released 19 September 2026 as the signed tag `momm-1.16.0` (plan in `references/plan-1.16.0.md`,
full record in `references/release-1.16.0.md`). It also carries Windows hardening (private
evidence folder, tools resolved to absolute paths) and the opt-in `--retry-invalid`. The
paragraphs below were written while it was a candidate and are kept as the design record. What it adds, all
off-by-default where it touches the network or the user's machine: per-CLI
token and cost accounting in reports, ledger and Setup Center; reviewer
ratings (`ledger.mjs --rate`) with a five-run floor and 30-day route
reliability that recommends only on ten or more runs; guidance layers behind a
per-file trust gate (untrusted text is never sent); `--split` with per-piece
quorum, over-ceiling hunks divided at line boundaries into consecutive valid
sub-hunks so routes read every line of a whole new file (on by default in
the dispatcher, lossless on reassembly; `--no-line-split` keeps the older
rule; a hunk stays whole as governor-direct scope only when one of its lines
is itself larger than the ceiling) and `--jobs` parallel
dispatch; an event-driven update clock with conditional GETs whose
automatic-update toggle is off by default and never enabled by an agent;
`update --check-all`; containment probes per CLI; one design system with a
theme toggle shared by the Setup Center and the private ledger.

E7, the modality registry (`references/plan-1.16.0-e7-modalities.md`, two
momm reviews): a shipped baseline `references/capabilities.json` (levels
verified only from help captures, otherwise documented) plus a per-machine
overlay written only by probes, with blockers that expire into `reprobe`
rather than silently clearing; `multi-review.mjs --capabilities`; attachment
routing and `--reviewers auto` on the effective cell (overlay over baseline)
with `requires` bound to argv or `missing_flag`; `probes.mjs <cli>
--modalities [--consent]` with synthetic material, content assertions and a
disclosure before any generation; `modality.mjs plan|run` for cross-route
chains with a separate immutable creative prompt, step-scoped harvest (a step
that produces nothing fails) and consent per run; a Setup Center Modalities
panel. Grok media is not bound in the review adapter because its containment
is `--deny Read`; its image and PDF cells route as `missing_flag` until a
staged-files-only read grant exists. Generation never runs inside a review.
Publication still needs the privacy scan, the signed tag and the evidence
refresh.

### Legacy bootstrap hardening — local follow-up to 1.15.1 (design record, pre-release wording)

Separately trusted bootstrap and migration helpers now distinguish missing tools,
failed signatures, missing receipts and legacy conflicts. Preparation verifies
the release workflow identity, issuer, repository, ref, workflow commit, package
hash and checked-out bytes before any candidate code runs. Migration previews the
exact protocol and scope, requires the approved plan hash and separate protocol
acceptance, and moves the old entry outside skill discovery with a rollback
journal. Project ledgers are never copied or merged. Active or ambiguous process
locks and changed entries fail closed; recovery is not a power-loss guarantee.
The explicit sensitive-diagnostic hard constraint is restored. Setup Center and
the public guide explain these routes rather than asking agents to invent them.

Local Windows tests include a genuine signed 1.15.1 preparation, synthetic legacy
installation and restoration; deterministic fixtures exercise failure paths.
Security review also reproduced Git replacement/object substitution and competing
rollback attempts. The candidate ignores replacement resolution, rejects modified
Git administration, checks object integrity and holds an exclusive recovery claim.
Windows executable shadowing has a real regression; tool paths are absolute and
outside the inspected clone. Untracked files fail verification. Prerequisites,
check timeouts and orphan claims have distinct diagnostics, without force repair.
These changes are not published. Native macOS/Linux matrix results, final peer
decisions and release verification remain required before a release claim.

Final September 13 repairs: updates fetch full ancestry and verify promotion and
Git connectivity across intervening commits; repeated explicit harness installs
preserve matching clean verified provenance. Existing update claims fail closed
instead of racy dead-PID reclamation, and receipt/journal decisions are rechecked
inside exclusivity. A stale claim may need manual inspection before recovery.
The hub version is stamped from the manifest; sitemap generation omits unverified
lastmod dates. The shared prompt covers new and legacy users without broadening
skill/harness scope. Governor locations normalize only within reviewed paths;
protocol commands use quoted absolute paths and failed ledger builds are visible.

### 1.15 — explicit updates and clearer public information (design record, pre-release wording)

Released 13 September 2026 (1.15.0, corrected by 1.15.1). The text below was written while it
was a candidate and is kept as the design record.

Implemented in the candidate: installation receipts with per-harness scopes;
manifest-only check, signed staged preview, explicit apply, protocol acceptance,
stable/pinned/main channels, retained offline rollback, daily opt-outs, executable
hashes, five focused information pages, and deterministic public-data rendering.
Publication remains gated by the OS/Node matrix, MOMM dispositions, privacy scans
and a verified Sigstore-signed tag. Do not call this candidate released until those
gates pass. Main-channel updates require a signed development checkpoint; an
ordinary unsigned branch head is not eligible. Legacy unsigned tags stay intact.

The candidate adds a source-linked version-history archive and an existing-user
upgrade prompt. Published releases, tags without Release records and untagged code
milestones are distinguished; gaps are not invented. Legacy installs must approve
a bootstrap, preserve their prior installation and establish an actual receipt.
Growing governor logs are streamed with full-byte hash rechecks, bounded individual
records and selected-run memory; corruption or concurrent mutation fails closed.
The completion command uses the absolute installed skill path from the project.
Public export regression tests now cover validation-before-write, sparse legacy
reports, canonical duplicate comparison and aliased preview roots. Filesystem I/O
failure is not a multi-file atomic transaction. Current documentation distinguishes
supervised POSIX groups from independently detached processes. CLI maintenance
refuses known Volta/Scoop/Chocolatey/asdf/mise-managed executable paths; executable
magic alone is not ownership proof, and unrecognized package managers remain a
discovery limitation. Declined-update assertions include an actual API call counter
and a positive control; exact-command endpoint checks cover successful launches.

Candidate release testing also found interrupted notice claims, changed ignore
rules stranding rollback, and browser default speech bypassing local-only voice
selection. Each now has a regression fixture. The signing workflow can reuse
matching verified tags on retry, and has an explicit main-checkpoint-only mode.
Claude's text review disables customizations and tools while retaining OAuth and
plan permissions (verified flag surface: 2.1.233); Grok preserves the supplied
prompt with --verbatim and disables subagents (1.0.5). Live re-verification is
still required; unsupported flags fail closed on older installations.
Output parsing now prefers the final review and refuses explicitly non-final
Grok envelopes; regression fixtures cover intermediate/final ordering. Copilot
requests non-streamed final text while preserving its viewer-only tool allowlist.
An unmet external-review quorum can no longer coexist with outstanding.complete.
Executable hashes are captured at dispatcher startup, not retroactively from
files changed during review; a changed installation clears verified-release status.

Candidate lifecycle hardening: peer-review/2 requires explicit completion and
artifact quotations; malformed/over-limit/error-wrapped replies fail closed before
normalization. A governor validator checks original report/log linkage, unique
item decisions, required before/after or refutation records, and current source,
test and output hashes. It records completion separately and keeps stale/deferred
work visibly open. The controlled zero-model-call regression runs real authored
tests before/after a seeded fix and tests conflicting/missing/forged decisions.
This validates consistency, not an agent's honesty, test adequacy or all harnesses.
Current source capture supports local text input and exact current Git text A/M
diffs; binary/deleted/renamed source and media lifecycle binding remain open.

Candidate reviewer reliability: real source probes completed after the former
120/180-second windows. The default base is now 180 seconds (deep: 240), with
existing Grok 1.5x headroom and explicit timeout overrides retained. Scope prose
is concise and useful novelty is optional; all material findings remain required.
--stream sends content-free elapsed/deadline/byte-count progress, never reasoning.
An explicit --effort medium is supported for locally verified Claude/Grok flags;
default leaves account settings alone. Output is decoded across UTF-8 chunks and
bounded in bytes, malformed JSON scans linearly, and Windows uses native/verified
npm bin launchers instead of shell argument interpretation. Transport fixtures
run in the OS/Node matrix; local success is not a cross-machine certification.
Grok's text adapter uses ordinary final JSON, explicit deny rules for read/search,
shell/edit, MCP and web tool classes, and a four-turn ceiling within the unchanged
wall-clock deadline. An empty --tools value did not disable reads in a local
1.0.5 canary; explicit deny rules withheld its marker. This is CLI policy, not an
OS filesystem sandbox or certification of every future binary. A 38 KB synthetic
control completed after an earlier quotation-invalid reply; real-source quorum
is still required. The local peer contract remains mandatory. Failed/non-final
probes are not successful reviews.

Stabilisation regressions now cover CLI/model errors versus real login failures,
partial installation receipts, comma-separated skill names, torn update claims,
strict-policy shape diagnostics, source text containing sample diffs, repository
root guidance, concurrent Git-source changes, and genuine a/b source directories.
The release seal refuses a dirty checkout; prepare requires the intended files
staged first. The signing job pins setup-node and queries successful exact-commit
push runs explicitly. Preview stream failures, slash redirects, copy feedback and
restored harness snippets have offline regressions. None of this marks the
candidate released or turns legacy decision counts into validated completion.

Candidate CLI maintenance now inventories all six installations independently of
governor self-exclusion. The dashboard shows installed/latest versions, source,
installation type and explicit update actions. Failed checks stay unknown; AGY
has no verified read-only latest query and needs an explicit native update.
Native updater commands bind to the detected path; npm commands bind to the
detected global prefix. Homebrew, project-local and unknown wrappers receive
guidance rather than a guessed global install. A launched terminal is not an
update success; changed versions invalidate prior live checks. Offline fixtures
cover inventory, failed native checks, prereleases, origins and declined consent.
Local Windows binaries were updated and re-probed on 2026-09-12; account quotas,
tier eligibility and real-source review quorum remain separate gates.

Quotation validation treats CRLF/LF as equivalent while retaining all other
literal characters and the original input byte hashes. This repairs a reproduced
cross-platform false rejection; it does not certify the cause of every earlier
invalid reply. Setup update endpoints require the displayed command, readiness
probes require the local token, and request bodies are byte-bounded and decoded
once. Supervised POSIX children now own groups; deadlines and normal leader exit
kill residual members. Handled shutdown signals allow nested dispatchers to
cancel their reviewer groups before bounded escalation. Windows retains taskkill
tree termination and a direct-child backstop. After a Windows leader exits
normally, ordinary helpers may no longer be addressable through that leader;
guaranteed residual cleanup needs OS job ownership, which is not implemented.
Cross-platform policy fixtures pass
locally; real POSIX descendant drills must pass in CI before release. This is not
OS sandboxing: an uncatchable crash, blocked event loop or independently detached
helper can defeat signal forwarding. Hard settlement still prevents hung pipes
from stranding the dispatcher or Setup Center.

Historical September scope: the attached API-key proposal then conflicted with
OAuth-only policy. The archived 11 October development direction above then
superseded that narrow proposal; both are historical, and neither overrides the
current OAuth-only policy or native activation gates. A
repository split, automatic execution of peer-authored
tests, independent benchmarking and marketing outreach remain separate decisions.

### Closed open item (design record, pre-release wording)

- **Fresh source-bearing release review** — the user approved the final dispatcher,
  dashboard, public website and documentation scopes for Claude and Antigravity,
  in addition to the previously approved updater/installer/protocol scopes.
  Approval is not a review result; each final scope still needs source-bound
  quorum, governor decisions and verification before publication.
