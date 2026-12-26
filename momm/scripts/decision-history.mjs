import { createHash } from "node:crypto";

// Hash the recorded object including its timestamp, independent of JSONL whitespace.
export function decisionHash(row) {
  return createHash("sha256").update(JSON.stringify(row)).digest("hex");
}

// Only a single deferred -> final pair in original order can supersede history.
// A dangling link, fork, reversed pair or changed binding has no effective ruling.
// Ordinary duplicate rows are retained for the governor's existing duplicate check.
export function decisionHistory(rows) {
  const groups = new Map(), revised = new Set(), obsolete = new Set(), invalid = new Set();
  const keyOf = row => JSON.stringify([row?.run_id, row?.item_id]);
  for (const row of rows) {
    if (row && Object.hasOwn(row, "supersedes_sha256")) revised.add(keyOf(row));
  }
  if (!revised.size) return { current: rows, invalid };
  for (const row of rows) {
    const key = keyOf(row);
    if (!revised.has(key)) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  for (const group of groups.values()) {
    const [previous, next] = group;
    const text = value => typeof value === "string" && !!value.trim();
    const valid = group.length === 2 && previous?.disposition === "deferred" && !Object.hasOwn(previous, "supersedes_sha256")
      && next?.supersedes_sha256 === decisionHash(previous) && ["applied","applied-with-modification","rejected","reviewed"].includes(next.disposition)
      && ["item_id","report_sha256","input_sha256"].every(field => /^[a-f0-9]{64}$/.test(previous[field]))
      && ["run_id","governor","reviewer","suggestion","reason"].every(field => text(previous[field])) && text(next.reason)
      && ["run_id","item_id","report_sha256","input_sha256","governor","reviewer","suggestion","finding_id"].every(field => previous[field] === next[field]);
    if (valid) obsolete.add(previous);
    else for (const row of group) invalid.add(row);
  }
  return { current: rows.filter(row => !obsolete.has(row) && !invalid.has(row)), invalid };
}
