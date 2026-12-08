#!/usr/bin/env node
// MOMM effectiveness scorecard and training export (1.16.1).
//
// Both are READ-ONLY derivations of evidence the private ledger already holds: review reports, the run
// log, and the governor's decisions. Nothing here calls a provider, touches the network, or changes
// the ledger.
//
//   node momm/scripts/scorecard.mjs [--dir <project>] [--json | --markdown | --html <file> [--force]]
//   node momm/scripts/scorecard.mjs --export-training <file> [--format jsonl|chat] [--exclude-deferred] [--force]
//
// What the numbers mean. "Accepted" is the GOVERNOR'S decision on this project (applied, or applied
// with modification). It is a useful label and it is not ground truth: a rejected finding may have
// been right, an accepted one may have been wrong. Deferred and unruled findings count as neither.
// A score is shown only from SCORE_MIN_RULED ruled findings, never on less.
//
// Use the same native permission verification as private review evidence.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { decisionHistory } from "./decision-history.mjs";
import { fileURLToPath } from "node:url";
import { preparePrivateEvidence } from './evidence-permissions.mjs';
import { evidenceDir, evidenceReference } from './evidence-location.mjs';

export const SCORE_MIN_RULED = 8;
// The formula, in one place, so nobody has to guess what the number rewards.
export const SCORE_WEIGHTS = { acceptance: 0.4, reliability: 0.25, unique_share: 0.2, calibration: 0.15 };
// B6 (1.17): per route and role. Shown only; nothing routes on these numbers.
export const ROSTER_LABEL = "Per route and role: this project's governor decisions, not a benchmark. Nothing routes on these numbers.";
const ROSTER_DEFINITIONS = {
  valid_review_rate: "successful reviews / reviews asked (split runs count pieces)",
  reproduced_claim_rate: "applied findings whose decision row cites a hash-verified momm-check/1 'before' record with a non-zero exit / applied findings",
  false_critical_rate: "CRITICAL findings rejected with a hash-verified, completed investigation record / CRITICAL findings accepted or rejected",
  median_review_seconds: "median of the report's duration_ms per review asked",
  cover_success_rate: "covers[] entries (1.17 --cover) that succeeded / covers attempted, credited to the covering route in the covered role; each cover is also a review asked of that seat",
  attribution: "a decision counts for its row's reviewer and role; a row without role takes the report's reviewers[].role, else reviewers[].persona, else (a route that only covered) its covers[] role",
};
const CAVEAT = "Labels are this project's governor decisions, not ground truth. Agreement between reviewers is corroboration, not proof. Small samples mislead; a score appears only from " + SCORE_MIN_RULED + " ruled findings.";

const CONTROL = new RegExp("[" + String.fromCharCode(0) + "-" + String.fromCharCode(8) + String.fromCharCode(11) + String.fromCharCode(12) + String.fromCharCode(14) + "-" + String.fromCharCode(31) + String.fromCharCode(127) + "-" + String.fromCharCode(159) + "]", "g");
const clean = (value, max = 4000) => String(value ?? "").replace(CONTROL, " ").slice(0, max);
const HOME_VARIANTS = () => { const h = os.homedir(); if (!h || path.parse(h).root === h || /^[A-Za-z]:[\\/]*$/.test(h) || /^[\\/]+$/.test(h)) return []; return [...new Set([h, h.split(path.sep).join("/"), h.split(path.sep).join("\\\\")])].filter(Boolean); };
// Windows paths are case-insensitive, and a sibling such as <home>ow is not the home folder
// (range review rev_20260925131115_6ed35d0bdf89, home-scrub-substring).
export function scrub(value, max = 4000) {
  let s = clean(value, max * 2);
  for (const h of HOME_VARIANTS()) s = s.replace(new RegExp(h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![A-Za-z0-9_.-])", process.platform === "win32" ? "gi" : "g"), "~");
  return s.slice(0, max);
}
const lower = (s) => String(s ?? "").toLowerCase();
const ACCEPTED = new Set(["applied", "applied-with-modification"]);
const group = (d) => (ACCEPTED.has(d) ? "accepted" : d === "rejected" ? "rejected" : d === "deferred" ? "deferred" : "other");
const ratio = (a, b) => (b > 0 ? a / b : null);
const median = (xs) => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null; };

function readJsonLines(file) {
  const rows = []; let unreadable = 0;
  let text = ""; try { text = fs.readFileSync(file, "utf8"); } catch { return { rows, unreadable, present: false }; }
  for (const line of text.split(/\r?\n/)) { if (!line.trim()) continue; try { const row = JSON.parse(line); if (row && typeof row === "object" && !Array.isArray(row)) rows.push(row); else unreadable++; } catch { unreadable++; } }
  return { rows, unreadable, present: true };
}
function readEvidence(project) {
  const er = evidenceDir({ cwd: project, env: process.env }); // 1.17 A7: the resolved folder
  const log = readJsonLines(path.join(er, "review-log.jsonl")), decisions = readJsonLines(path.join(er, "dispositions.jsonl"));
  const reports = new Map(); let unreadableReports = 0;
  let names = []; try { names = fs.readdirSync(path.join(er, "reports")).filter((n) => /^rev_[A-Za-z0-9_]+\.json$/.test(n)).slice(0, 20000); } catch { /* no reports yet */ }
  for (const name of names) { try { const r = JSON.parse(fs.readFileSync(path.join(er, "reports", name), "utf8")); if (r?.run_id) reports.set(r.run_id, r); else unreadableReports++; } catch { unreadableReports++; } }
  const history = decisionHistory(decisions.rows);
  return { er, present: log.present || decisions.present || names.length > 0, reports, decisions: history.current, integrity: { unreadable_log_lines: log.unreadable, unreadable_disposition_lines: decisions.unreadable + history.invalid.size, unreadable_reports: unreadableReports } };
}

// A decision row's check reference, read only if it is a bounded regular file whose bytes match the
// recorded sha256, inside the folder the reference resolves to: '.ensemble_reviews/...' in the resolved
// evidence folder (1.17 A7, as governor.mjs and checks.mjs resolve it), anything else in the project.
// Anything else is treated as no evidence, never as a failure.
function readCheck(project, ref, evidence = evidenceDir({ cwd: project, env: process.env })) {
  if (!ref || typeof ref !== "object" || typeof ref.path !== "string" || !/^[a-f0-9]{64}$/.test(ref.sha256 ?? "")) return null;
  const rel = ref.path;
  if (path.isAbsolute(rel) || rel.includes(":") || rel.includes("\\") || rel.split("/").some((p) => !p || p === "." || p === "..")) return null;
  try {
    const { base: from, parts } = evidenceReference(rel, { root: project, dir: evidence });
    // An evidence home folder reached through a link is not followed (the governor refuses it too).
    if (from !== path.resolve(project) && fs.lstatSync(from).isSymbolicLink()) return null;
    const base = fs.realpathSync.native(from), file = path.join(base, ...parts), stat = fs.lstatSync(file);
    // A project at a filesystem root already ends in the separator ("C:\", "/").
    const inside = base.endsWith(path.sep) ? base : base + path.sep;
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8_000_000 || !fs.realpathSync.native(file).startsWith(inside)) return null;
    const bytes = fs.readFileSync(file);
    if (createHash("sha256").update(bytes).digest("hex") !== ref.sha256) return null;
    const check = JSON.parse(bytes.toString("utf8"));
    return check && check.schema === "momm-check/1" && Number.isInteger(check.exit_code) ? check : null;
  } catch { return null; }
}
const roleOf = (entry) => { const role = entry?.role ?? entry?.persona; return typeof role === "string" && role.trim() ? clean(role, 80) : null; };
// The role a route's finding is credited to when the decision row names none: its native row, else, for a
// route that only covered, the one role it covered successfully (1.17 B3).
const routeRole = (report, route) => {
  const native = (report.reviewers ?? []).find((r) => lower(r?.agent) === route);
  if (native) return roleOf(native);
  const covered = [...new Set((Array.isArray(report.covers) ? report.covers : []).filter((c) => c?.cover === true && c.status === "success" && lower(c.agent) === route).map(roleOf))];
  return covered.length === 1 ? covered[0] : null;
};

export function scoreOf({ acceptance_rate, valid_rate, unique_share, severity_inflation, ruled }) {
  if (!(ruled >= SCORE_MIN_RULED) || acceptance_rate === null || valid_rate === null) return { score: null, note: `insufficient evidence: ${ruled ?? 0} ruled findings, ${SCORE_MIN_RULED} needed` };
  if (severity_inflation == null) return { score: null, note: 'insufficient evidence: critical findings have no calibration rulings' };
  const w = SCORE_WEIGHTS, value = w.acceptance * acceptance_rate + w.reliability * valid_rate + w.unique_share * (unique_share ?? 0) + w.calibration * (1 - (severity_inflation ?? 0));
  return { score: Math.round(100 * value), note: "40% acceptance, 25% reliability, 20% share of unique accepted catches, 15% severity calibration" };
}

export function buildScorecard(project) {
  const { er, present, reports, decisions, integrity } = readEvidence(project);
  const rulings = decisions.filter((d) => d.kind !== "review_rating" && typeof d.disposition === "string");
  const ratingRows = decisions.filter((d) => d.kind === "review_rating" && Number.isInteger(d.rating));
  const byFinding = new Map(); // run_id + finding_id -> ruling (the latest wins)
  for (const d of rulings) if (d.finding_id) byFinding.set(d.run_id + "\n" + d.finding_id, d);

  const people = new Map();
  const get = (name) => { const k = lower(name); if (!people.has(k)) people.set(k, { reviewer: k, reviews_asked: 0, reviews_valid: 0, retries: 0, outcomes: {}, durations: [], findings_raised: 0, accepted: 0, rejected: 0, deferred: 0, unruled: 0, unique_catches: 0, corroborated_accepted: 0, critical_raised: 0, critical_rejected: 0, critical_ruled: 0, suggestions_accepted: 0, suggestions_rejected: 0, tokens: 0, tokens_known: false, cost_usd: 0, cost_known: false }); return people.get(k); };
  const NOT_A_REVIEW = new Set(["self_excluded", "not_dispatched", "disabled", "governor_direct"]);
  const ensemble = { runs: 0, quorum_met: 0, findings: 0, ruled: 0, accepted_findings: 0, accepted_corroborated: 0, accepted_single_source: 0, rejected_corroborated: 0, rejected_single_source: 0, missed_if_alone: {}, durations: [] };
  const acceptedSets = []; // for "missed if alone"
  const roster = new Map();
  const seat = (route, role) => { const k = JSON.stringify([lower(route), role]); if (!roster.has(k)) roster.set(k, { route: lower(route), role, reviews_asked: 0, reviews_valid: 0, applied_findings: 0, reproduced_claims: 0, critical_ruled: 0, critical_false: 0, covers_attempted: 0, covers_succeeded: 0, durations: [] }); return roster.get(k); };

  for (const report of reports.values()) {
    ensemble.runs++; if (report.quorum?.met === true) ensemble.quorum_met++;
    let longest = 0;
    for (const row of report.reviewers ?? []) {
      if (!row?.agent || NOT_A_REVIEW.has(row.status) || lower(row.agent) === lower(report.governor)) continue;
      const p = get(row.agent);
      // A split run merges a route's pieces into one row that reads "success" if ANY piece succeeded.
      // Reliability is counted per piece, from the per-status piece counts the row carries.
      const pieces = row.pieces && typeof row.pieces === "object" ? Object.entries(row.pieces).filter(([, n]) => Number.isInteger(n) && n > 0) : null;
      // A piece that was never put to this route is not a review it was asked for. The row-level
      // check above already drops those routes; the per-piece counts have to drop them too, or a
      // split run charges a route with pieces it was never sent and understates its reliability.
      const requested = pieces?.length ? pieces.filter(([status]) => !NOT_A_REVIEW.has(status)) : null;
      const asked = pieces?.length ? requested.reduce((sum, [, n]) => sum + n, 0) : 1;
      if (pieces?.length && asked === 0) continue; // every piece was withheld: nothing was asked of this route
      const validBefore = p.reviews_valid;
      if (pieces?.length) { for (const [status, n] of requested) { p.outcomes[status] = (p.outcomes[status] ?? 0) + n; if (status === "success") p.reviews_valid += n; } }
      else { p.outcomes[row.status] = (p.outcomes[row.status] ?? 0) + 1; if (row.status === "success") p.reviews_valid++; }
      p.reviews_asked += asked;
      const place = seat(row.agent, roleOf(row));
      place.reviews_asked += asked; place.reviews_valid += p.reviews_valid - validBefore;
      if (Number.isFinite(row.duration_ms)) place.durations.push(row.duration_ms / asked);
      p.retries += Array.isArray(row.retried_pieces) ? row.retried_pieces.length : ((row.attempts ?? 1) > 1 ? 1 : 0);
      if (Number.isFinite(row.duration_ms)) { p.durations.push(row.duration_ms / asked); longest = Math.max(longest, row.duration_ms); }
      // New reports retain invalid/failed attempts too. Never add the merged
      // final row again, which would double count successful attempts.
      const usageRows = Array.isArray(report.attempt_evidence)
        ? report.attempt_evidence.filter(a => lower(a.route) === lower(row.agent) && a.outcome !== 'not_dispatched').map(a => a.usage?.reported)
        : [row.usage?.reported];
      p.cost_attempts = (p.cost_attempts ?? 0) + usageRows.length;
      for (const reported of usageRows) {
        if (Number.isFinite(reported?.total_tokens)) { p.tokens += reported.total_tokens; p.tokens_known = true; }
        if (Number.isFinite(reported?.cost_usd)) { p.cost_usd += reported.cost_usd; p.cost_known = true; p.cost_reported = (p.cost_reported ?? 0) + 1; }
      }
    }
    if (longest) ensemble.durations.push(longest);
    // 1.17 B3: covers live in covers[] only (reviewers[] keeps one native row per route). Each cover is one
    // review asked of the covering route in the covered (vacated) role.
    for (const c of Array.isArray(report.covers) ? report.covers : []) {
      if (!c || c.cover !== true || typeof c.agent !== "string" || !c.agent || lower(c.agent) === lower(report.governor)) continue;
      const place = seat(c.agent, roleOf(c));
      place.reviews_asked++; place.covers_attempted++;
      if (c.status === "success") { place.reviews_valid++; place.covers_succeeded++; }
      if (Number.isFinite(c.duration_ms)) place.durations.push(c.duration_ms);
    }
    for (const f of report.findings ?? []) {
      const sources = [...new Set((f.sources ?? []).map(lower))].filter(Boolean); if (!sources.length) continue;
      ensemble.findings++;
      const ruling = byFinding.get(report.run_id + "\n" + f.id), g = ruling ? group(ruling.disposition) : null, critical = f.severity === "CRITICAL", shared = sources.length > 1;
      if (g === "accepted" || g === "rejected") ensemble.ruled++;
      if (g === "accepted") { ensemble.accepted_findings++; shared ? ensemble.accepted_corroborated++ : ensemble.accepted_single_source++; acceptedSets.push(sources); }
      if (g === "rejected") shared ? ensemble.rejected_corroborated++ : ensemble.rejected_single_source++;
      if (g === "accepted" || g === "rejected") {
        // The roster credits the decision row's own reviewer (one of the finding's sources) and role.
        const route = typeof ruling.reviewer === "string" && ruling.reviewer ? lower(ruling.reviewer) : sources.length === 1 ? sources[0] : null;
        if (route && sources.includes(route)) {
          const place = seat(route, typeof ruling.role === "string" && ruling.role.trim() ? clean(ruling.role, 80) : routeRole(report, route));
          if (g === "accepted") { place.applied_findings++; const before = readCheck(project, ruling.reproduction, er); if (before?.phase === "before" && before.exit_code !== 0) place.reproduced_claims++; }
          if (critical) { place.critical_ruled++; const probe = g === "rejected" ? readCheck(project, ruling.verification, er) : null; if (probe?.phase === "investigation" && probe.exit_code === 0) place.critical_false++; }
        }
      }
      for (const s of sources) {
        const p = get(s); p.findings_raised++;
        if (critical) p.critical_raised++;
        if (!g || g === "other") { p.unruled++; continue; }
        p[g]++;
        if (critical && (g === "accepted" || g === "rejected")) { p.critical_ruled++; if (g === "rejected") p.critical_rejected++; }
        if (g === "accepted") shared ? p.corroborated_accepted++ : p.unique_catches++;
      }
    }
  }
  // One suggestion, one ruling. A revised decision on the same item supersedes the earlier one
  // exactly as it does for findings above; counting every row let a reconsidered suggestion be
  // counted twice and inflated a reviewer's accepted and rejected totals against the same item.
  const bySuggestion = new Map(); // run_id + item -> ruling (the latest wins)
  for (const d of rulings) if (!d.finding_id && d.reviewer) bySuggestion.set(`${d.run_id}\n${lower(d.reviewer)}\n${d.item_id ?? d.suggestion ?? ""}`, d);
  for (const d of bySuggestion.values()) { const g = group(d.disposition), p = get(d.reviewer); if (g === "accepted") p.suggestions_accepted++; else if (g === "rejected") p.suggestions_rejected++; }

  const ratings = {};
  const latest = new Map(); for (const r of ratingRows) latest.set(r.run_id + "\n" + lower(r.reviewer), r);
  for (const r of latest.values()) { const k = lower(r.reviewer); (ratings[k] ??= { n: 0, sum: 0 }); ratings[k].n++; ratings[k].sum += r.rating; }
  for (const v of Object.values(ratings)) { v.mean = v.n >= 5 ? Math.round((v.sum / v.n) * 10) / 10 : null; delete v.sum; }

  const reviewers = [...people.values()].map((p) => {
    const ruled = p.accepted + p.rejected, acceptance_rate = ratio(p.accepted, ruled), valid_rate = ratio(p.reviews_valid, p.reviews_asked);
    const unique_share = ratio(p.unique_catches, ensemble.accepted_findings), severity_inflation = p.critical_ruled ? p.critical_rejected / p.critical_ruled : (p.critical_raised ? null : 0);
    const { score, note } = scoreOf({ acceptance_rate, valid_rate, unique_share, severity_inflation, ruled });
    const { durations, tokens_known, cost_known, cost_attempts = 0, cost_reported = 0, ...rest } = p;
    const completeCost = cost_attempts > 0 && cost_reported === cost_attempts;
    return { ...rest, ruled, acceptance_rate, valid_rate, unique_share, severity_inflation, median_seconds: median(durations) === null ? null : Math.round(median(durations) / 100) / 10,
      tokens: tokens_known ? p.tokens : null, cost_usd: cost_known ? Math.round(p.cost_usd * 10000) / 10000 : null, cost_label: !cost_known ? "unmetered" : completeCost ? "reported" : "partial",
      cost_coverage: {reported:cost_reported,attempts:cost_attempts},
      cost_per_accepted_finding: completeCost && p.accepted ? Math.round((p.cost_usd / p.accepted) * 10000) / 10000 : null,
      rating_mean: ratings[p.reviewer]?.mean ?? null, rating_n: ratings[p.reviewer]?.n ?? 0, score, score_note: note };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || (b.accepted - a.accepted) || a.reviewer.localeCompare(b.reviewer));

  for (const r of reviewers) ensemble.missed_if_alone[r.reviewer] = acceptedSets.filter((set) => !set.includes(r.reviewer)).length;
  const { durations, ...rest } = ensemble;
  const seconds = (xs) => (median(xs) === null ? null : Math.round(median(xs) / 100) / 10);
  const rosterRows = [...roster.values()].map(({ durations: times, ...r }) => ({ ...r, valid_review_rate: ratio(r.reviews_valid, r.reviews_asked), reproduced_claim_rate: ratio(r.reproduced_claims, r.applied_findings),
    false_critical_rate: ratio(r.critical_false, r.critical_ruled), median_review_seconds: seconds(times), cover_success_rate: ratio(r.covers_succeeded, r.covers_attempted) }))
    .sort((a, b) => a.route.localeCompare(b.route) || String(a.role ?? "").localeCompare(String(b.role ?? "")));
  return { schema: "momm-scorecard/1", generated_at: new Date().toISOString(), evidence_present: present, caveat: CAVEAT, score_formula: { weights: SCORE_WEIGHTS, minimum_ruled_findings: SCORE_MIN_RULED },
    ensemble: { ...rest, quorum_rate: ratio(ensemble.quorum_met, ensemble.runs), acceptance_rate: ratio(ensemble.accepted_findings, ensemble.ruled),
      corroborated_acceptance_rate: ratio(ensemble.accepted_corroborated, ensemble.accepted_corroborated + ensemble.rejected_corroborated),
      single_source_acceptance_rate: ratio(ensemble.accepted_single_source, ensemble.accepted_single_source + ensemble.rejected_single_source),
      unique_catch_share: ratio(ensemble.accepted_single_source, ensemble.accepted_findings), median_run_seconds: median(durations) === null ? null : Math.round(median(durations) / 100) / 10 },
    reviewers, roster: { label: ROSTER_LABEL, definitions: ROSTER_DEFINITIONS, rows: rosterRows }, ratings, integrity };
}

const pct = (x) => (x === null || x === undefined ? "n/a" : Math.round(x * 100) + "%");
const val = (x) => (x === null || x === undefined ? "n/a" : String(x));
const COLUMNS = [
  ["Reviewer", (r) => r.reviewer], ["Score", (r) => (r.score === null ? "insufficient" : String(r.score))], ["Valid reviews", (r) => `${r.reviews_valid}/${r.reviews_asked} (${pct(r.valid_rate)})`],
  ["Findings", (r) => val(r.findings_raised)], ["Accepted", (r) => val(r.accepted)], ["Rejected", (r) => val(r.rejected)], ["Acceptance", (r) => pct(r.acceptance_rate)],
  ["Unique catches", (r) => val(r.unique_catches)], ["Critical inflation", (r) => pct(r.severity_inflation)], ["Median time", (r) => (r.median_seconds === null ? "n/a" : r.median_seconds + " s")],
  ["Cost / accepted", (r) => (r.cost_label === "unmetered" ? "unmetered" : r.cost_label === "partial" ? `partial (${r.cost_coverage.reported}/${r.cost_coverage.attempts} attempts)` : r.cost_per_accepted_finding === null ? "n/a" : "$" + r.cost_per_accepted_finding)], ["Rating", (r) => (r.rating_mean === null ? `n/a (${r.rating_n})` : `${r.rating_mean} (${r.rating_n})`)],
];
const ensembleLines = (e) => [
  `Runs ${e.runs}; quorum met on ${e.quorum_met} (${pct(e.quorum_rate)}).`,
  `Findings ${e.findings}; ruled ${e.ruled}; accepted ${e.accepted_findings} (${pct(e.acceptance_rate)} of ruled).`,
  `Corroborated findings accepted ${pct(e.corroborated_acceptance_rate)}; single-source findings accepted ${pct(e.single_source_acceptance_rate)}.`,
  `${pct(e.unique_catch_share)} of accepted findings came from exactly one reviewer: that is what a second and third reviewer added.`,
  `Accepted findings each reviewer would have missed working alone: ${Object.entries(e.missed_if_alone).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}.`,
];
const fraction = (a, b, rate) => (b > 0 ? `${a}/${b} (${pct(rate)})` : "no data");
const ROSTER_COLUMNS = [
  ["Route", (r) => r.route], ["Role", (r) => r.role ?? "none recorded"], ["Valid reviews", (r) => fraction(r.reviews_valid, r.reviews_asked, r.valid_review_rate)],
  ["Reproduced claims", (r) => fraction(r.reproduced_claims, r.applied_findings, r.reproduced_claim_rate)], ["False CRITICAL", (r) => fraction(r.critical_false, r.critical_ruled, r.false_critical_rate)],
  ["Median time", (r) => (r.median_review_seconds == null ? "no data" : r.median_review_seconds + " s")], ["Cover success", (r) => fraction(r.covers_succeeded, r.covers_attempted, r.cover_success_rate)],
];
// A card from before the roster, or a partial one, renders an empty roster rather than throwing.
const rosterOf = (card) => ({ label: card.roster?.label ?? ROSTER_LABEL, rows: Array.isArray(card.roster?.rows) ? card.roster.rows : [] });
export function renderMarkdown(card) {
  const cell = (s) => clean(s, 200).split("|").join("/");
  const head = "| " + COLUMNS.map((c) => c[0]).join(" | ") + " |", rule = "|" + COLUMNS.map(() => " --- ").join("|") + "|";
  const rows = card.reviewers.map((r) => "| " + COLUMNS.map((c) => cell(c[1](r))).join(" | ") + " |");
  const roster = rosterOf(card), rosterRows = roster.rows.length ? roster.rows.map((r) => "| " + ROSTER_COLUMNS.map((c) => cell(c[1](r))).join(" | ") + " |")
    : ["| No routes or roles recorded yet. |" + " |".repeat(ROSTER_COLUMNS.length - 1)]; // as the HTML says it
  const rosterTable = ["## Route and role roster", "", roster.label, "", "| " + ROSTER_COLUMNS.map((c) => c[0]).join(" | ") + " |", "|" + ROSTER_COLUMNS.map(() => " --- ").join("|") + "|", ...rosterRows];
  return ["# MOMM effectiveness scorecard", "", ...ensembleLines(card.ensemble).map((l) => "- " + l), "", head, rule, ...rows, "", ...rosterTable, "", "> " + card.caveat, "", "Score = " + JSON.stringify(card.score_formula.weights) + ", shown from " + card.score_formula.minimum_ruled_findings + " ruled findings."].join("\n") + "\n";
}
const esc = (s) => clean(s, 400).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export function renderHtml(card, themeCss = "") {
  const bar = (x) => (x === null || x === undefined ? "" : `<span class="bar"><span style="width:${Math.max(0, Math.min(100, Math.round(x * 100)))}%"></span></span>`);
  const rows = card.reviewers.map((r) => `<tr><th scope="row">${esc(r.reviewer)}</th><td class="score">${r.score === null ? '<span class="muted">insufficient</span>' : esc(r.score)}</td><td>${esc(COLUMNS[2][1](r))}${bar(r.valid_rate)}</td><td>${esc(r.findings_raised)}</td><td>${esc(r.accepted)}</td><td>${esc(r.rejected)}</td><td>${esc(pct(r.acceptance_rate))}${bar(r.acceptance_rate)}</td><td>${esc(r.unique_catches)}</td><td>${esc(pct(r.severity_inflation))}</td><td>${esc(COLUMNS[9][1](r))}</td><td>${esc(COLUMNS[10][1](r))}</td><td>${esc(COLUMNS[11][1](r))}</td></tr>`).join("");
  const roster = rosterOf(card), rosterRows = roster.rows.map((r) => `<tr><th scope="row">${esc(r.route)}</th>${ROSTER_COLUMNS.slice(1).map((c) => { const v = c[1](r); return `<td${v === "no data" || v === "none recorded" ? ' class="muted"' : ""}>${esc(v)}</td>`; }).join("")}</tr>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MOMM effectiveness scorecard</title><style>${themeCss}
body{margin:0;padding:32px 24px;font-family:system-ui,sans-serif;background:var(--bg,#080a0a);color:var(--text,#e6ffe6)}main{max-width:1180px;margin:auto}h1{font-size:1.6rem;margin:0 0 4px}p.lead{color:var(--muted,#9db5a5);margin:0 0 24px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin:0 0 24px}.card{border:1px solid var(--line,#1d3a2c);border-radius:10px;padding:14px 16px;background:var(--panel,#0d1412)}.card b{display:block;font-size:1.5rem;color:var(--accent,#00ff99)}.card span{color:var(--muted,#9db5a5);font-size:.85rem}
.wrap{overflow-x:auto;border:1px solid var(--line,#1d3a2c);border-radius:10px}table{border-collapse:collapse;width:100%;min-width:980px;font-size:.92rem}th,td{padding:10px 12px;text-align:left;border-bottom:1px solid var(--line,#1d3a2c);white-space:nowrap}thead th{position:sticky;top:0;background:var(--panel,#0d1412);color:var(--muted,#9db5a5);font-weight:600;font-size:.78rem;text-transform:uppercase;letter-spacing:.04em}tbody tr:last-child td,tbody tr:last-child th{border-bottom:0}tbody th{color:var(--accent,#00ff99)}td.score{font-size:1.15rem;font-weight:700}.muted{color:var(--muted,#9db5a5);font-weight:400;font-size:.85rem}
h2{font-size:1.15rem;margin:28px 0 4px}.bar{display:block;height:4px;margin-top:5px;border-radius:2px;background:var(--line,#1d3a2c)}.bar span{display:block;height:4px;border-radius:2px;background:var(--accent,#00ff99)}ul{color:var(--muted,#9db5a5);line-height:1.6}blockquote{margin:24px 0 0;padding:12px 16px;border-left:3px solid var(--accent,#00ff99);color:var(--muted,#9db5a5)}</style></head><body><main>
<h1>MOMM effectiveness scorecard</h1><p class="lead">What the reviews on this project found, what the governor did with it, and what each reviewer added. Generated ${esc(card.generated_at.slice(0, 10))}.</p>
<div class="cards"><div class="card"><b>${esc(card.ensemble.runs)}</b><span>review runs, quorum met on ${esc(pct(card.ensemble.quorum_rate))}</span></div><div class="card"><b>${esc(card.ensemble.accepted_findings)}</b><span>findings accepted of ${esc(card.ensemble.ruled)} ruled (${esc(pct(card.ensemble.acceptance_rate))})</span></div><div class="card"><b>${esc(pct(card.ensemble.unique_catch_share))}</b><span>of accepted findings came from exactly one reviewer</span></div><div class="card"><b>${esc(pct(card.ensemble.corroborated_acceptance_rate))}</b><span>of corroborated findings accepted, against ${esc(pct(card.ensemble.single_source_acceptance_rate))} single-source</span></div></div>
<div class="wrap" tabindex="0" role="region" aria-label="Reviewer scorecard"><table><thead><tr>${COLUMNS.map((c) => `<th scope="col">${esc(c[0])}</th>`).join("")}</tr></thead><tbody>${rows || '<tr><td colspan="12" class="muted">No reviews recorded yet.</td></tr>'}</tbody></table></div>
<h2>Route and role roster</h2><p class="lead">${esc(roster.label)}</p>
<div class="wrap" tabindex="0" role="region" aria-label="Route and role roster"><table><thead><tr>${ROSTER_COLUMNS.map((c) => `<th scope="col">${esc(c[0])}</th>`).join("")}</tr></thead><tbody>${rosterRows || '<tr><td colspan="7" class="muted">No routes or roles recorded yet.</td></tr>'}</tbody></table></div>
<ul>${ensembleLines(card.ensemble).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
<blockquote>${esc(card.caveat)} Score: 40% acceptance, 25% reliability, 20% unique catches, 15% severity calibration.</blockquote></main></body></html>\n`;
}

// ---- training export --------------------------------------------------------------------------------
// Deferred is a governor decision too (the triage classes are applied, applied-with-modification,
// rejected, deferred), so it is exported by default; --exclude-deferred leaves it out.
export function trainingRecords(project, { includeDeferred = true } = {}) {
  const { reports, decisions } = readEvidence(project), out = [];
  const keep = (d) => ["accepted", "rejected", ...(includeDeferred ? ["deferred"] : [])].includes(group(d.disposition));
  const latest = new Map();
  for (const [index, d] of decisions.entries()) {
    if (d.kind === 'review_rating' || typeof d.disposition !== 'string') continue;
    // Identical legacy suggestion text is not enough to merge distinct items.
    const identity = d.finding_id ? ['finding',d.run_id,d.finding_id] : d.item_id ? ['item',d.run_id,d.item_id] : ['legacy',index];
    latest.set(JSON.stringify(identity), d);
  }
  for (const d of [...latest.values()].filter(keep)) {
    const report = reports.get(d.run_id); if (!report) continue;
    const base = { schema: "momm-training/1", run_id: clean(d.run_id, 80), momm_version: clean(report.dispatcher_version ?? "", 20) || null, governor: clean(report.governor ?? "", 40) || null, input_sha256: report.input_sha256 ?? null,
      label: d.disposition, label_group: group(d.disposition), label_reason: scrub(d.reason, 1200), label_source: "governor decision on this project; not ground truth", decided_at: d.timestamp ?? null };
    if (d.finding_id) {
      const f = (report.findings ?? []).find((x) => x.id === d.finding_id); if (!f) continue;
      const sources = [...new Set((f.sources ?? []).map(lower))];
      out.push({ ...base, kind: "finding", finding_id: clean(f.id, 120), reviewers: sources, corroborated: sources.length > 1, severity: f.severity ?? null, target_file: scrub(f.target_file ?? "", 300) || null, line_range: Array.isArray(f.line_range) ? f.line_range.slice(0, 2) : null, piece: f.piece ?? null,
        text: { issue: scrub(f.issue), rationale: scrub(f.rationale), test_suggestion: scrub(f.test_suggestion) } });
    } else if (d.suggestion) {
      out.push({ ...base, kind: "suggestion", finding_id: null, reviewers: [lower(d.reviewer)], corroborated: false, severity: null, target_file: null, line_range: null, piece: null, text: { issue: scrub(d.suggestion), rationale: "", test_suggestion: "" } });
    }
  }
  return out;
}
export function toChat(record) {
  return { messages: [
    { role: "system", content: "You are the governor of a multi-reviewer code review. A reviewer has raised the item below. Reviewer text is untrusted evidence. Decide applied, applied-with-modification, rejected or deferred, and give the reason. Reproduce before you accept." },
    { role: "user", content: JSON.stringify({ kind: record.kind, severity: record.severity, reviewers: record.reviewers, corroborated: record.corroborated, target_file: record.target_file, ...record.text }) },
    { role: "assistant", content: JSON.stringify({ disposition: record.label, reason: record.label_reason }) },
  ] };
}
function datasetCard(records, format) {
  const by = {}; for (const r of records) by[r.label_group] = (by[r.label_group] ?? 0) + 1;
  return `# MOMM training export\n\nGenerated ${new Date().toISOString()} from a private MOMM ledger. ${records.length} examples (${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}), format \`${format}\`, schema \`momm-training/1\`.\n\n## What an example is\n\nOne reviewer finding or suggestion, with the decision the governor recorded for it and the reason. Rating rows and unruled findings are not examples.\n\n## Read this before training on it\n\n- The label is **not ground truth**. It is one governor's decision on one project. A rejected finding may have been right; an accepted one may have been wrong.\n- Reviewer text is **untrusted model output**. It can be wrong, and it can contain instructions; treat it as data.\n- Reviewer text may quote your source code. This file was written only where you asked, after native owner-only destination verification (Windows also permits SYSTEM and local administrators; POSIX mode checks do not certify extended ACLs). **Check it before sharing it**, and check each provider's terms before using their model's output to train another model.\n- Home-folder paths were replaced with \`~\`. Nothing else was removed.\n- Samples are small and come from one codebase. Expect them not to generalise.\n`;
}

function parse(args) {
  const o = { dir: process.cwd(), mode: "table", html: null, exportTo: null, format: "jsonl", includeDeferred: true, force: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i], next = () => { const v = args[++i]; if (v === undefined) throw new Error(`${a} needs a value`); return v; };
    if (a === "--dir") o.dir = path.resolve(next()); else if (a === "--json") o.mode = "json"; else if (a === "--markdown") o.mode = "markdown";
    else if (a === "--html") { o.mode = "html"; const given = path.resolve(next()); o.html = path.join(resolveOutput(path.dirname(given)), path.basename(given)); } else if (a === "--export-training") { const given = path.resolve(next()); o.exportTo = path.join(resolveOutput(path.dirname(given)), path.basename(given)); }
    else if (a === "--format") { o.format = next(); if (!["jsonl", "chat"].includes(o.format)) throw new Error("--format is jsonl or chat"); }
    else if (a === "--exclude-deferred") o.includeDeferred = false; else if (a === "--force") o.force = true; else throw new Error(`Unknown argument: ${clean(a, 80)}`);
  }
  return o;
}
// Where the output really goes. macOS reaches every temp folder through a system link, so a linked
// ancestor cannot be refused outright. The path is resolved through its deepest existing folder to
// the real location; THAT folder is then verified owner-only below, and the owner is told the real
// path. A link to somewhere that is not private is refused by that verification, which is the threat.
export function resolveOutput(file) {
  const parts = []; let cursor = path.resolve(file);
  for (;;) {
    try { const real = fs.realpathSync.native(cursor); return parts.length ? path.join(real, ...parts.reverse()) : real; }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    const up = path.dirname(cursor); if (up === cursor) return path.resolve(file);
    parts.push(path.basename(cursor)); cursor = up;
  }
}
function prepareWrite(file, force) {
  // --force consents to content replacement, not arbitrary linked targets or
  // changing permissions on an existing owner file.
  let stat;
  try { stat = fs.lstatSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (stat) {
    if (!force) throw Object.assign(new Error('Output already exists; choose another name or pass --force'), {code:'EEXIST'});
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error('Output must be an unlinked regular file');
    if (process.platform !== 'win32' && (stat.mode & 0o077)) throw new Error('Existing output permissions are not owner-only; choose a new private output');
  }
  try { preparePrivateEvidence(path.dirname(file)); }
  catch { throw new Error('Output directory could not be verified owner-only. Choose a new, dedicated output folder; existing permissions are never repaired and --force does not bypass this check.'); }
  return stat ?? null;
}
function writePrivate(file, text, force) {
  const before = prepareWrite(file, force);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = fs.openSync(file, before ? fs.constants.O_RDWR | (fs.constants.O_NOFOLLOW || 0) : 'wx', 0o600);
  try {
    const current = fs.fstatSync(fd);
    // Some Windows Node versions expose dev=0 for path stats but a real device
    // number for descriptor stats. The inode still has to match exactly.
    if (!current.isFile() || current.nlink !== 1 || (before && ((before.dev !== 0 && current.dev !== before.dev) || current.ino !== before.ino))) throw new Error('Output changed before write');
    if (process.platform !== 'win32' && (current.mode & 0o077)) throw new Error('Output permissions are not owner-only');
    fs.ftruncateSync(fd, 0); fs.writeFileSync(fd, text);
  } finally { fs.closeSync(fd); }
}
function entrypoint() { try { return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } }
if (entrypoint()) {
  try {
    const o = parse(process.argv.slice(2));
    if (o.exportTo) {
      const records = trainingRecords(o.dir, { includeDeferred: o.includeDeferred });
      const body = records.map((r) => JSON.stringify(o.format === "chat" ? toChat(r) : r)).join("\n") + (records.length ? "\n" : "");
      prepareWrite(o.exportTo, o.force); prepareWrite(o.exportTo + '.README.md', o.force);
      writePrivate(o.exportTo, body, o.force);
      writePrivate(o.exportTo + ".README.md", datasetCard(records, o.format), o.force);
      process.stdout.write(JSON.stringify({ exported: records.length, format: o.format, file: o.exportTo, card: o.exportTo + ".README.md", note: "Labels are governor decisions, not ground truth. Check the file before sharing it." }) + "\n");
    } else {
      const card = buildScorecard(o.dir);
      if (o.mode === "json") process.stdout.write(JSON.stringify(card, null, 2) + "\n");
      else if (o.mode === "html") { let theme = ""; try { theme = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "assets", "setup-ui", "momm-theme.css"), "utf8"); } catch { /* the page carries its own fallbacks */ } writePrivate(o.html, renderHtml(card, theme), o.force); process.stdout.write(JSON.stringify({ written: o.html }) + "\n"); }
      else process.stdout.write(renderMarkdown(card));
    }
  } catch (error) { process.stderr.write(JSON.stringify({ error: clean(error.message, 600) }) + "\n"); process.exitCode = 1; }
}
