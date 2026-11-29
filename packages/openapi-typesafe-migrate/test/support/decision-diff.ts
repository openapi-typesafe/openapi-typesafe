import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { intendedDecisionRule } from "./intended-differences.js";

/**
 * Compares two fixture decision dumps (fixture-decisions.ts) of the same recorded projects and
 * writes each file whose decision differs, with its text and the rule of intended-differences.ts
 * that explains it (or UNEXPLAINED), as one JSON line.
 *
 * Usage: node --import ./test/support/register-typescript-imports.mjs
 *   test/support/decision-diff.ts --projects <recorded.jsonl> --old <dump> --new <dump> --out <file>
 */

interface FileDecision {
  readonly path: string;
  readonly decision: string;
  readonly words: readonly string[];
}

interface DumpLine {
  readonly index: number;
  readonly decisions: readonly FileDecision[] | "failed";
}

interface Project {
  readonly files: Readonly<Record<string, string>>;
  readonly unlisted: Readonly<Record<string, string>>;
}

const { values } = parseArgs({
  options: {
    projects: { type: "string" },
    old: { type: "string" },
    new: { type: "string" },
    out: { type: "string" },
  },
});

const OUTSIDE_RE = /^\/|(?:^|\/)\.\.(?:\/|$)|^[A-Za-z]:/;
const readLines = (path: string | undefined): string[] =>
  readFileSync(path ?? "", "utf8")
    .split("\n")
    .filter(Boolean);

// The same order and filter as fixture-decisions.ts, so a dump's index names its project.
const projects = [...new Set(readLines(values.projects))]
  .map((line) => JSON.parse(line) as Project)
  .filter((project) =>
    Object.keys({ ...project.files, ...project.unlisted }).every((path) => !OUTSIDE_RE.test(path)),
  );
const byIndex = (path: string | undefined): Map<number, DumpLine> =>
  new Map(
    readLines(path)
      .map((line) => JSON.parse(line) as DumpLine)
      .map((d) => [d.index, d]),
  );
const oldDump = byIndex(values.old);
const newDump = byIndex(values.new);

const decisionsOf = (line: DumpLine | undefined): Map<string, string> =>
  new Map(
    line === undefined || line.decisions === "failed"
      ? [["*", "failed"]]
      : line.decisions.map(({ path, decision }) => [path, decision]),
  );

const report: string[] = [];
for (const [index, project] of projects.entries()) {
  const before = decisionsOf(oldDump.get(index));
  const after = decisionsOf(newDump.get(index));
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    const [old, current] = [before.get(path) ?? "nothing", after.get(path) ?? "nothing"];
    if (old !== current) {
      const text = project.files[path] ?? project.unlisted[path] ?? "";
      // A file's decision may follow from another file of the project, such as the Makefile
      // that includes it, so the whole project is the fallback text of the rules.
      const fileRule = intendedDecisionRule(text);
      const projectText = Object.values({ ...project.files, ...project.unlisted }).join("\n");
      const rule = fileRule === "UNEXPLAINED" ? intendedDecisionRule(projectText) : fileRule;
      report.push(JSON.stringify({ index, path, old, new: current, rule, text }));
    }
  }
}
writeFileSync(values.out ?? "", report.length === 0 ? "" : `${report.join("\n")}\n`);
process.stdout.write(`${report.length} differing decisions\n`);
