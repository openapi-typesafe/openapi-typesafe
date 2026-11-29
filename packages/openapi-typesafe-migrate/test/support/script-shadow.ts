import { type ShellTextFindings, shellTextFindings } from "../../src/domain/command-migration.js";
import { namesOriginalPackage } from "../../src/domain/package-names.js";
import { scriptFindings } from "../../src/domain/shell-policy/script-findings.js";
import type { Project } from "./decision-changes.js";
import { explainScriptChange, type ScriptChange } from "./intended-differences.js";
import { knownOldReaderMiss } from "./known-misses.js";
import type { FuzzCase } from "./shell-fuzz.js";
import {
  brokenProperties,
  type Oracle,
  oraclePrograms,
  type ToolResult,
} from "./shell-fuzz-oracle.js";

/**
 * The shadow comparison of ADR-048 step 2: the old reader of shell scripts and command strings
 * (`shellTextFindings`) against the parser, InvocationFinder and policy (`scriptFindings`) on
 * the same text. Every text whose decision differs is a change that a step 2 rule must explain,
 * and on a fuzz case bash must accept the new decision.
 */

const SHELL_FILE_RE = /\.(?:sh|bash)$|(?:^|\/)\.husky\/[^_/][^/]*$/;
const NO_PLACE = (): string => "";

/** A decision as the dumps record it, from the findings of one text. */
export function resultOf(found: ShellTextFindings): ToolResult {
  const words = found.manualSteps.flatMap((step) =>
    step.kind === "old-name-in-command"
      ? [step.word]
      : step.kind === "old-package-file"
        ? [step.path]
        : [],
  );
  return { isRenamed: found.edits.length > 0, words, stepCount: found.manualSteps.length };
}

const decisionOf = ({ isRenamed, stepCount }: ToolResult): string =>
  isRenamed ? "renamed" : stepCount > 0 ? "reported" : "nothing";

/** The change of one text between the readers, or undefined when both decide the same. */
export function shadowChange(
  text: string,
  path: string,
  isSyntaxError: (text: string) => boolean,
): ScriptChange | undefined {
  const old = resultOf(shellTextFindings(text, NO_PLACE));
  const current = resultOf(scriptFindings(text, NO_PLACE));
  if (decisionOf(old) === decisionOf(current)) {
    return undefined;
  }
  const decisions = { old: decisionOf(old), new: decisionOf(current) };
  const words = { oldWords: old.words, newWords: current.words };
  const base = { path, text, projectText: text, isOldRunEmpty: false };
  return { ...base, ...decisions, ...words, isSyntaxError: isSyntaxError(text) };
}

/** The strings of a JSON text that name an original package: the command strings among them. */
function jsonStrings(text: string): string[] {
  const found: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === "string" && namesOriginalPackage(value)) {
      found.push(value);
    } else if (typeof value === "object" && value !== null) {
      Object.values(value).forEach(visit);
    }
  };
  try {
    visit(JSON.parse(text));
  } catch {
    // A JSONC file the plain parser rejects holds no string this comparison needs.
  }
  return found;
}

/** The texts of a fixture project that the step 2 readers read, by path. */
export function scriptTexts(project: Project): { path: string; text: string }[] {
  return Object.entries(project.files).flatMap(([path, text]) => {
    if (SHELL_FILE_RE.test(path)) {
      return [{ path, text }];
    }
    return path.endsWith(".json")
      ? jsonStrings(text).map((string) => ({ path, text: string }))
      : [];
  });
}

/**
 * The label of a fuzz case's change: the step 2 rule, unless bash rejects the new decision; then
 * the known miss that explains it, or ORACLE REJECTS.
 */
export function checkedScriptChange(change: ScriptChange, fuzz: FuzzCase, oracle: Oracle): string {
  const rule = explainScriptChange(change);
  const programs = oraclePrograms(fuzz, oracle);
  if (programs === undefined) {
    return rule;
  }
  const broken = brokenProperties(fuzz, programs, resultOf(scriptFindings(fuzz.text, NO_PLACE)));
  const problem = broken[0];
  if (problem === undefined) {
    return rule;
  }
  const miss = knownOldReaderMiss(fuzz, problem);
  return miss === undefined ? `ORACLE REJECTS: ${problem}` : `known miss: ${miss}`;
}
