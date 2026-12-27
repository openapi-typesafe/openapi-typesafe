import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DecisionChange } from "./intended-differences.js";
import { FUZZ_KINDS, type FuzzCase, fuzzCases } from "./shell-fuzz.js";

/**
 * The decisions that differ between the dumps of rc.16 and of the tip (ADR-048 step 0), from
 * decision-dumps/: the recorded fixture projects (fixture-decisions.ts) and the fuzz corpus of
 * seed 1, 100 cases per kind (shell-fuzz-cli.ts `--dump`).
 */

export const DUMPS = join(import.meta.dirname, "decision-dumps");
/** The fuzz corpus of the dumps: shell-fuzz-cli.ts `--seed 1 --count 100`. */
/** The seed and the cases per kind of the recorded fuzz dumps. */
export const DUMP_SEED = 1;
export const DUMP_COUNT = 100;
/** A path that would leave the project folder, which fixture-decisions.ts leaves out. */
const OUTSIDE_RE = /^\/|(?:^|\/)\.\.(?:\/|$)|^[A-Za-z]:/;

interface FileDecision {
  readonly path: string;
  readonly decision: string;
  readonly words: readonly string[];
}

interface ProjectLine {
  readonly index: number;
  readonly decisions: readonly FileDecision[] | "failed";
}

interface FuzzLine {
  readonly kind: string;
  readonly index: number;
  readonly decision: string;
  readonly words: readonly string[];
}

/** A recorded fixture project: its listed files and the ignored ones. */
export interface Project {
  readonly files: Readonly<Record<string, string>>;
  readonly unlisted: Readonly<Record<string, string>>;
}

const linesOf = <T>(path: string): T[] =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);

/** The recorded projects, in the order and with the filter of fixture-decisions.ts. */
export function recordedProjects(path = join(DUMPS, "fixture-projects.jsonl")): Project[] {
  const lines = [...new Set(readFileSync(path, "utf8").split("\n").filter(Boolean))];
  return lines
    .map((line) => JSON.parse(line) as Project)
    .filter((project) =>
      Object.keys({ ...project.files, ...project.unlisted }).every(
        (name) => !OUTSIDE_RE.test(name),
      ),
    );
}

const NO_DECISION: FileDecision = { path: "", decision: "nothing", words: [] };

function decisionMap(line: ProjectLine | undefined): Map<string, FileDecision> {
  if (line === undefined || line.decisions === "failed") {
    return new Map([["*", { ...NO_DECISION, path: "*", decision: "failed" }]]);
  }
  return new Map(line.decisions.map((decision) => [decision.path, decision]));
}

/** The changed decisions of the files of `projects` between two fixture dumps. */
export function fixtureChanges(
  projects: readonly Project[],
  oldPath = join(DUMPS, "fixtures-rc16.jsonl"),
  newPath = join(DUMPS, "fixtures-tip.jsonl"),
): (DecisionChange & { readonly index: number })[] {
  const oldLines = new Map(linesOf<ProjectLine>(oldPath).map((line) => [line.index, line]));
  const newLines = new Map(linesOf<ProjectLine>(newPath).map((line) => [line.index, line]));
  return projects.flatMap((project, index) => {
    const before = decisionMap(oldLines.get(index));
    const after = decisionMap(newLines.get(index));
    const all = { ...project.files, ...project.unlisted };
    const projectText = Object.values(all).join("\n");
    return [...new Set([...before.keys(), ...after.keys()])].flatMap((path) => {
      const old = before.get(path) ?? NO_DECISION;
      const current = after.get(path) ?? NO_DECISION;
      if (old.decision === current.decision) {
        return [];
      }
      const text = all[path] ?? "";
      const isOldRunEmpty = before.size === 0;
      return [{ index, path, text, projectText, isOldRunEmpty, ...pair(old, current) }];
    });
  });
}

const pair = (old: FileDecision | FuzzLine, current: FileDecision | FuzzLine) => ({
  old: old.decision,
  new: current.decision,
  oldWords: old.words,
  newWords: current.words,
});

/** The changed decisions of the fuzz corpus between two fuzz dumps. */
export function fuzzChanges(
  oldPath = join(DUMPS, "fuzz-rc16.jsonl"),
  newPath = join(DUMPS, "fuzz-tip.jsonl"),
): (DecisionChange & { readonly index: number; readonly fuzz: FuzzCase })[] {
  const key = (line: FuzzLine): string => `${line.kind}#${line.index}`;
  const oldLines = new Map(linesOf<FuzzLine>(oldPath).map((line) => [key(line), line]));
  const newLines = new Map(linesOf<FuzzLine>(newPath).map((line) => [key(line), line]));
  return FUZZ_KINDS.flatMap((kind, kindIndex) =>
    fuzzCases(kind, DUMP_SEED + kindIndex, DUMP_COUNT).flatMap((fuzz, index) => {
      const old = oldLines.get(`${kind}#${index}`);
      const current = newLines.get(`${kind}#${index}`);
      if (old === undefined || current === undefined || old.decision === current.decision) {
        return [];
      }
      const base = { kind, index, path: fuzz.path, text: fuzz.text, projectText: fuzz.text };
      return [{ ...base, fuzz, isOldRunEmpty: false, ...pair(old, current) }];
    }),
  );
}
