import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { fixtureChanges, recordedProjects } from "./decision-changes.js";
import { explainDecisionChange } from "./intended-differences.js";

/**
 * Compares two fixture decision dumps (fixture-decisions.ts) of the same recorded projects and
 * writes each file whose decision differs, with its text and the rule of intended-differences.ts
 * or the known regression (known-regressions.ts) that explains it, or UNEXPLAINED, as one JSON
 * line.
 *
 * Usage: node --import ./test/support/register-typescript-imports.mjs
 *   test/support/decision-diff.ts --projects <recorded.jsonl> --old <dump> --new <dump> --out <file>
 */

const { values } = parseArgs({
  options: {
    projects: { type: "string" },
    old: { type: "string" },
    new: { type: "string" },
    out: { type: "string" },
  },
});

const changes = fixtureChanges(recordedProjects(values.projects), values.old, values.new);
const report = changes.map((change) =>
  JSON.stringify({
    index: change.index,
    path: change.path,
    old: change.old,
    new: change.new,
    rule: explainDecisionChange(change),
    text: change.text,
  }),
);
writeFileSync(values.out ?? "", report.length === 0 ? "" : `${report.join("\n")}\n`);
process.stdout.write(`${report.length} differing decisions\n`);
