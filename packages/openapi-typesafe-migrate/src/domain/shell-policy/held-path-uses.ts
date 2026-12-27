import type { Finding, HeldProgram, Locate } from "../argument-findings.js";
import type { FileVariables, VariableProgramUse } from "../file-variables.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { WordSpan } from "../word-places.js";
import type { Decision } from "./decide.js";
import {
  heldPathChange,
  type PathContext,
  type SearchPathChange,
  searchPathStep,
} from "./search-path.js";

/**
 * A variable that holds the bare generator name (`GEN=openapi-typescript`, a make `GEN :=`, a CI
 * `env` or Dockerfile `ENV` value) runs it where it is used as the program (`$GEN a.yaml`), so
 * the PATH rule (search-path.ts) reads each use. A use after a PATH change that may make the
 * name run a wrapper keeps the variable whole (ADR-048, atomic renames): no rename of its value,
 * no renamed flag after any use of it, and one step at the value that names the use. The parts
 * meet in the findings of one file, linked by the variable's name: each reading tags its
 * findings (`Finding.held`), and `heldPathFindings` decides once all are found.
 */

/** The name a program word expands as a whole: `$GEN`, `${GEN}`, `$(GEN)`, `{{gen}}`. */
const EXPANDED_NAME_RE = /^(?:\$\{?|\$\(|\{\{\s*)([A-Za-z_][A-Za-z0-9_]*)/;

/** The name of the variable a program word expands, or "" where the tool cannot tell it. */
export const expandedName = (written: string): string => EXPANDED_NAME_RE.exec(written)?.[1] ?? "";

/** A finding with its part in a variable, unless an earlier reading gave it one. */
export const withHeld = (finding: Finding, held: HeldProgram): Finding =>
  finding.held === undefined ? { ...finding, held } : finding;

/**
 * The finding of a use that runs a variable's bare generator name after a PATH change. Where
 * the file sets the variable, the step goes to the value; else it stays here, at the use.
 */
function pathUseFinding(
  program: ShellWord,
  { name, searchPath }: { name: string; searchPath: SearchPathChange },
  context: ProgramPathContext,
): Finding {
  const location = context.locate(program.start);
  const use = `${program.raw} at ${location}`;
  const valueSpans = context.variables.referenceAt(program)?.valueSpans;
  const manualStep = {
    kind: "old-name-in-command",
    location,
    word: program.raw,
    searchPath,
  } as const;
  return {
    offset: program.start,
    manualStep,
    wordSpan: { start: program.start, end: program.end },
    held: { role: "path-use", name, searchPath, use, valueSpans },
  };
}

/** What the PATH rule reads a program with: the text's variables and PATH, and its places. */
export interface ProgramPathContext {
  readonly variables: FileVariables;
  readonly locate: Locate;
  readonly path: PathContext;
}

/**
 * A program word as the PATH rule reads it: the policy's decision, the variable it expands, and
 * the findings of the word itself, its rename proven by the argv (proven-rename.ts).
 */
export interface PathProgram {
  readonly decision: Decision;
  readonly variable: VariableProgramUse | undefined;
  readonly wordFindings: () => readonly Finding[];
}

/**
 * The step of a program that a PATH change may make run another file, or undefined. A program
 * that expands a variable is read at this use. A variable's value is read where it is set too,
 * with the PATH of its text: an over-approximation (a step, never a wrong rename) that also
 * covers the values that run where the tool reads no use (an alias, another file).
 */
export function programPathFindings(
  invocation: Invocation,
  index: number,
  program: PathProgram,
  context: ProgramPathContext,
): Finding[] | undefined {
  const { words } = invocation;
  const word = words[index];
  const at = { ...context.path, variables: context.variables, locate: context.locate };
  const { variable, decision } = program;
  if (word !== undefined && variable !== undefined && variable.program !== "other") {
    const searchPath = heldPathChange(words, index, at);
    const name = expandedName(variable.written);
    // Make and just paste the value here: its rename edits the value, which the step keeps.
    const pasted = variableUseFindings(program.wordFindings(), name);
    return searchPath === undefined
      ? undefined
      : [pathUseFinding(word, { name, searchPath }, context), ...pasted];
  }
  return decision.kind === "rename" ? searchPathStep(words, index, at) : undefined;
}

/**
 * The findings of a program that expands a variable and of the flags after it, tagged: a rename
 * of the program is one in the variable's value, which make and just paste at the use.
 */
export const variableUseFindings = (found: readonly Finding[], name: string): Finding[] =>
  found.map((finding) =>
    withHeld(finding, {
      role: finding.change?.kind === "command-renamed" ? "value" : "use",
      name,
    }),
  );

/** Why a variable is kept whole: the PATH change, and the use it reaches, where one is read. */
interface Blocker {
  readonly searchPath: SearchPathChange;
  readonly use: string | undefined;
}

/** Whether a finding is a PATH step (search-path.ts): a bare name kept for a PATH change. */
const isPathStep = ({ manualStep }: Finding): boolean =>
  manualStep?.kind === "old-name-in-command" && manualStep.searchPath !== undefined;

/** Whether a finding is the PATH step of a value, read where the value is set. */
const isValuePathStep = (finding: Finding): boolean =>
  finding.held?.role === "value" && isPathStep(finding);

/**
 * Where a finding that no reading tagged changes or keeps a word: its edit, or the word of a
 * PATH step, which a reading of a value that does not know its variable gives (make).
 */
const untaggedSpan = (finding: Finding): WordSpan | undefined =>
  finding.edit ?? (isPathStep(finding) ? finding.wordSpan : undefined);

/**
 * The variables to keep whole, each with why: the first use that runs it after a PATH change,
 * else a PATH step of its value.
 */
function blockers(findings: readonly Finding[]): Map<string, Blocker> {
  const found = new Map<string, Blocker>();
  for (const finding of findings) {
    const { held, manualStep } = finding;
    if (held?.role === "path-use" && held.name !== "" && found.get(held.name)?.use === undefined) {
      found.set(held.name, { searchPath: held.searchPath, use: held.use });
    } else if (held !== undefined && isValuePathStep(finding) && !found.has(held.name)) {
      const searchPath =
        manualStep?.kind === "old-name-in-command" ? manualStep.searchPath : "open";
      found.set(held.name, { searchPath: searchPath ?? "open", use: undefined });
    }
  }
  return found;
}

/** The step that keeps the program of a variable's value, naming the use where one is read. */
function keptValueStep(finding: Finding, blocker: Blocker, source: string): Finding {
  const { edit, change, manualStep, offset, held } = finding;
  const span = edit ?? finding.wordSpan;
  const placed = change ?? manualStep;
  const location = placed !== undefined && "location" in placed ? placed.location : "";
  const word = span === undefined ? "" : source.slice(span.start, span.end);
  return {
    offset,
    manualStep: {
      kind: "old-name-in-command",
      location,
      word,
      searchPath: blocker.searchPath,
      ...(blocker.use === undefined ? {} : { pathUse: blocker.use }),
    },
    ...(span === undefined ? {} : { wordSpan: { start: span.start, end: span.end } }),
    ...(held === undefined ? {} : { held }),
  };
}

/** Where the file writes a value of a kept variable. */
interface KeptValue {
  readonly span: WordSpan;
  readonly name: string;
  readonly blocker: Blocker;
}

/** The variables a file keeps whole: by name, where their values are, which the file sets. */
interface KeptVariables {
  readonly byName: ReadonlyMap<string, Blocker>;
  /**
   * The values of kept variables: their renames, and what a reader says (make) of where they
   * are written, which a reading that does not know the variable may rename too.
   */
  readonly spans: readonly KeptValue[];
  readonly values: ReadonlySet<string>;
}

/** The span of a finding that renames the program of a value, or its kept step. */
function valueSpan(finding: Finding): WordSpan | undefined {
  const { edit, change } = finding;
  if (edit !== undefined && change?.kind === "command-renamed") {
    return edit;
  }
  // A kept value is a step already where an earlier join of the findings kept it.
  return isValuePathStep(finding) ? finding.wordSpan : undefined;
}

/** The kept value whose span holds a finding's edit, if any. */
const keptValueAt = (spans: readonly KeptValue[], edit: WordSpan | undefined) =>
  edit === undefined
    ? undefined
    : spans.find(({ span }) => span.start <= edit.start && edit.end <= span.end);

/** The values of the kept variables that the findings show. */
function keptSpans(findings: readonly Finding[], byName: ReadonlyMap<string, Blocker>) {
  return findings.flatMap(({ held, ...finding }): KeptValue[] => {
    const blocker = held === undefined ? undefined : byName.get(held.name);
    if (held === undefined || blocker === undefined) {
      return [];
    }
    const { name } = held;
    if (held.role === "path-use") {
      return (held.valueSpans ?? []).map((span) => ({ span, name, blocker }));
    }
    const span = held.role === "value" ? valueSpan({ ...finding, held }) : undefined;
    return span === undefined ? [] : [{ span, name, blocker }];
  });
}

/** The variables of the findings to keep whole, with where their values are. */
function keptVariables(findings: readonly Finding[]): KeptVariables {
  const byName = blockers(findings);
  const spans = byName.size === 0 ? [] : keptSpans(findings, byName);
  const values = new Set<string>();
  for (const finding of findings) {
    const { held } = finding;
    const name =
      held?.role === "value" ? held.name : keptValueAt(spans, untaggedSpan(finding))?.name;
    if (name !== undefined && held?.role !== "path-use") {
      values.add(name);
    }
  }
  return { byName, spans, values };
}

/** A finding that no reading tagged, in a kept value: its renames are kept too. */
function untaggedFinding(finding: Finding, kept: KeptVariables, source: string): Finding[] {
  const { change } = finding;
  const value = keptValueAt(kept.spans, untaggedSpan(finding));
  if (value === undefined) {
    return [finding];
  }
  if (change?.kind === "flag-renamed") {
    return [];
  }
  const tagged = { ...finding, held: { role: "value", name: value.name } } as const;
  return change?.kind === "command-renamed" || isPathStep(finding)
    ? [keptValueStep(tagged, value.blocker, source)]
    : [finding];
}

/** One finding as the kept variables leave it: no renamed flag, the value's rename a step. */
function heldFinding(finding: Finding, kept: KeptVariables, source: string): Finding[] {
  const { held, change } = finding;
  if (held === undefined) {
    return untaggedFinding(finding, kept, source);
  }
  const blocker = kept.byName.get(held.name);
  if (blocker === undefined) {
    return [finding];
  }
  if (held.role === "path-use") {
    // The value's step names this use; with no value in the file, the use keeps its own step.
    return kept.values.has(held.name) ? [{ offset: finding.offset, held }] : [finding];
  }
  if (change?.kind === "flag-renamed") {
    return [];
  }
  const isKept = change?.kind === "command-renamed" || isValuePathStep(finding);
  return held.role === "value" && isKept ? [keptValueStep(finding, blocker, source)] : [finding];
}

/**
 * The findings of a file with each variable that runs after a PATH change kept whole: every
 * rename of its value's program becomes a step that names the use, and no flag of its value or
 * after a use of it is renamed. Running it again changes nothing, so a front-end may apply it
 * to its findings at each step of joining them.
 */
export function heldPathFindings(findings: readonly Finding[], source: string): Finding[] {
  const kept = keptVariables(findings);
  return kept.byName.size === 0
    ? [...findings]
    : findings.flatMap((finding) => heldFinding(finding, kept, source));
}
