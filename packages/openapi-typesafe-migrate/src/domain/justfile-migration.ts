import type { Finding } from "./argument-findings.js";
import { type CommandMigration, textFindings } from "./command-migration.js";
import { type HeldValue, withHeldValues } from "./exported-values.js";
import type { FileVariables } from "./file-variables.js";
import {
  assignmentsOf,
  exportedNames,
  type JustAssignment,
  valueExpression,
} from "./just-assignments.js";
import {
  appendedLiteralsOf,
  firstOperandDefinition,
  heldLiterals,
  isFirstPartProgram,
  stringRunsGenerator,
} from "./just-concatenations.js";
import { interpolationsOf, type JustLiteral } from "./just-expressions.js";
import { justfileVariables, recipeVariablesOf } from "./just-file-variables.js";
import {
  type ParameterDefault,
  type RecipeHeader,
  recipeHeaders,
} from "./just-recipe-parameters.js";
import { recipeScripts } from "./just-recipe-scripts.js";
import { literalScript } from "./just-scripts.js";
import {
  isWindowsRecipeShell,
  otherProgramRecipes,
  type RecipeProgram,
} from "./just-shebang-recipes.js";
import { type JustPart, type JustSource, singleSource } from "./just-source.js";
import { justVariableValues } from "./just-variable-values.js";
import { recipeFindings, recipeScriptReads } from "./justfile-file-system.js";
import { pushTo } from "./list-append.js";
import { otherProgramFindings } from "./other-programs.js";
import type { EmbeddedRead, RunGraphOf } from "./shell-policy/embedded-findings.js";
import type { EmbeddedScript } from "./source/embedded-script.js";
import { sourceOffset } from "./source/source-map.js";
import { spanCover } from "./source/span-cover.js";
import { applyTextEdits } from "./text-edits.js";
import {
  type ProgramDefinition,
  type VariableProgram,
  variablePrograms,
} from "./variable-programs.js";

/**
 * Justfiles. just puts the value of a variable into a recipe line before the shell runs it, so a
 * variable can hold the generator command: `gen := "npx openapi-typescript"`, then
 * `{{gen}} a.yaml -it`. Each string literal and backtick of a just expression (a value, a
 * parameter default, an interpolation) is migrated where it is written, as a command line; the
 * flags after a variable set to the generator, or to such a variable (`run := gen`), where it is
 * used. A value that just computes (`env_var_or_default("GEN", "npx openapi-typescript")`, an
 * `if`) and a recipe parameter may run another program, so the flags after them are reported.
 * A recipe with a shebang for another program (`#!/usr/bin/env python3`) is code of that
 * language: it is reported when it names an old package. Everything else is shell text, read
 * as the embedded scripts of just-scripts.ts through the parser and policy of ADR-048.
 */

/** A value that is the name of another variable. */
const NAME_VALUE_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** The literal that is the whole value, or undefined for another expression. */
function onlyString({ value, literals }: JustAssignment): JustLiteral | undefined {
  const [literal] = literals;
  if (literals.length !== 1 || literal?.kind !== "string") {
    return undefined;
  }
  return value.length === literal.end - literal.start ? literal : undefined;
}

/**
 * The definitions of a value that just computes from `literals`, or that the command line gives:
 * it may be a string that runs the generator, and it may be anything else.
 */
function computedDefinitions(name: string, literals: readonly JustLiteral[]): ProgramDefinition[] {
  const other: ProgramDefinition = { name, kind: "command", runsGenerator: false };
  const isMaybeGenerator = literals.some(stringRunsGenerator);
  return isMaybeGenerator ? [{ name, kind: "command", runsGenerator: true }, other] : [other];
}

/** Each assignment as the programs it can set: a reference, a command, or a computed value. */
function assignmentDefinitions(assignment: JustAssignment): ProgramDefinition[] {
  const { name, value, operands } = assignment;
  if (NAME_VALUE_RE.test(value)) {
    return [{ name, kind: "reference", target: value }];
  }
  if (operands?.[0] !== undefined && isFirstPartProgram(operands)) {
    return [firstOperandDefinition(name, operands[0])];
  }
  const literal = onlyString(assignment);
  return literal === undefined
    ? computedDefinitions(name, assignment.literals)
    : [{ name, kind: "command", runsGenerator: stringRunsGenerator(literal) }];
}

/** A parameter: its default, and the command line, which can set anything. */
function parameterDefinitions({ name, literals, target }: ParameterDefault): ProgramDefinition[] {
  const fromCommandLine = computedDefinitions(name, literals);
  return target === undefined
    ? fromCommandLine
    : [{ name, kind: "reference", target }, ...fromCommandLine];
}

/** The recipes that another program runs (just-shebang-recipes.ts), as its code. */
const otherProgramSteps = (
  text: string,
  recipes: readonly RecipeProgram[],
  locate: (offset: number) => string,
): Finding[] =>
  otherProgramFindings(
    recipes.map(({ start, end, place, program }) => ({
      code: text.slice(start, end),
      place,
      program,
    })),
    locate,
  );

/** What the shell texts of a justfile are read from. */
interface JustReads {
  readonly assignments: readonly JustAssignment[];
  readonly headers: readonly RecipeHeader[];
  readonly defaults: readonly ParameterDefault[];
  readonly programs: ReadonlyMap<string, VariableProgram>;
  readonly variables: FileVariables;
  /** The variables a recipe line at an offset sees: its recipe's own parameters. */
  readonly recipeVariables: (offset: number) => FileVariables;
  /** The project's call graph with a recipe's shell in it (just-calls.ts). */
  readonly graphOf: RunGraphOf | undefined;
}

/**
 * The embedded scripts of a justfile: its recipe lines and shell shebang recipes, and the
 * literals that become command text (values, parameter defaults, interpolations), each with the
 * file's variables; a string appended to a value gives its words to the value's program.
 */
function justReads(text: string, reads: JustReads): EmbeddedRead[] {
  const { assignments, headers, defaults, programs, variables } = reads;
  const { scripts, skipped } = recipeScripts(text, { assignments, headers });
  const recipeLiterals = scripts.length === 0 ? [] : interpolatedLiterals(text, skipped);
  const others = [...defaults.flatMap((found) => found.literals), ...recipeLiterals];
  const literals = heldLiterals(assignments, others);
  const appended = appendedLiteralsOf(assignments, programs).map(({ literal, program }) => ({
    script: literalScript(text, literal),
    variables,
    appendedTo: program,
  }));
  // cmd.exe or PowerShell runs the recipe lines and command literals on Windows, if set so.
  const shell = isWindowsRecipeShell(text) ? { isWindowsShell: true } : {};
  const lineShell = (script: EmbeddedScript) => (script.mode === "line" ? shell : {});
  return [
    ...recipeScriptReads(scripts).map((read) => ({
      ...read,
      variables: reads.recipeVariables(sourceOffset(read.script.map, 0)),
      ...lineShell(read.script),
      graphOf: reads.graphOf,
    })),
    ...literals.map(({ literal, holds }) => ({
      script: literalScript(text, literal),
      variables,
      holds,
      ...shell,
      // What a backtick's commands write is its value, which a recipe may run (round 22).
      isOutputValue: literal.kind === "backtick",
    })),
    ...appended,
  ];
}

/** The literals of the interpolations of recipe lines: not of the text that just reads. */
function interpolatedLiterals(text: string, skipped: readonly { start: number; end: number }[]) {
  // Sorted and merged once (round 21): a scan of every span per interpolation was square work.
  const isSkipped = spanCover(
    skipped
      .filter(({ start, end }) => end > start)
      .map(({ start, end }) => ({ start, end: end - 1 })),
  );
  return interpolationsOf(text)
    .filter((found) => !isSkipped(found.start))
    .flatMap((found) => found.literals);
}

/** What a module's findings are read with: its held values and the call graph of its recipes. */
export interface JustContext {
  /** The held values of a file of the module, by its path. */
  readonly heldOf?: ((path: string) => readonly HeldValue[] | undefined) | undefined;
  /** The graph a shell run is read in, by its file, where it starts there, and its text. */
  readonly graphOf?:
    | ((path: string, at: number, text: string) => ReturnType<RunGraphOf>)
    | undefined;
}

/** The held values of the files of a module, at their places in its text. */
const heldValuesOf = ({ parts }: JustSource, { heldOf }: JustContext): HeldValue[] =>
  parts.flatMap(({ path, start }) =>
    (heldOf?.(path) ?? []).map(({ span, readBy }) => ({
      span: { start: span.start + start, end: span.end + start },
      readBy,
    })),
  );

/** The graph of a shell run by its place in the text of the module. */
const runGraphOf = (source: JustSource, { graphOf }: JustContext): RunGraphOf | undefined =>
  graphOf &&
  ((offset, run) => {
    const { path, at } = source.placeOf(offset);
    return graphOf(path, at, run);
  });

/** The findings by the file that each is in. */
function byFile(source: JustSource, findings: readonly Finding[]) {
  const found = new Map<string, Finding[]>();
  for (const finding of findings) {
    pushTo(found, source.partAt(finding.offset).path, finding);
  }
  return found;
}

/** The findings of a just module, by the file that each is in (just-source.ts). */
export function justFindings(
  source: JustSource,
  context: JustContext = {},
): ReadonlyMap<string, readonly Finding[]> {
  const { text, locate } = source;
  const assignments = assignmentsOf(text);
  const headers: RecipeHeader[] = recipeHeaders(text);
  const defaults = headers.flatMap((header) => header.defaults);
  const programs = variablePrograms([
    ...assignments.flatMap(assignmentDefinitions),
    ...defaults.flatMap(parameterDefinitions),
  ]);
  const exported = exportedNames(
    text,
    assignments,
    headers.flatMap((header) => header.parameters),
  );
  const unknown = source.ambiguousNames(assignments);
  const values = justVariableValues(text, assignments.map(valueExpression), headers, unknown);
  const variables = justfileVariables({ values: values.fileValues, programs, exported });
  const recipeVariables = recipeVariablesOf(
    values.assigned,
    headers,
    { programs, exported },
    values.ownValues,
  );
  const known = { assignments, headers, defaults, programs, variables, recipeVariables };
  const reads = justReads(text, { ...known, graphOf: runGraphOf(source, context) });
  const all = [
    ...recipeFindings(text, reads, locate),
    ...otherProgramSteps(text, otherProgramRecipes(text, headers), locate),
  ];
  return byFile(source, withHeldValues(all, text, heldValuesOf(source, context)));
}

/** Migrate one file of a just module, given the findings of the module in it. */
export function migrateJustPart(
  source: JustSource,
  path: string,
  findings: readonly Finding[],
): CommandMigration {
  const { edits, changes, manualSteps } = textFindings(findings, source.text);
  const { text, start } = source.parts.find((part) => part.path === path) as JustPart;
  const own = edits.map((edit) => ({
    ...{ ...edit, start: edit.start - start, end: edit.end - start },
  }));
  return { text: applyTextEdits(text, own), changes, manualSteps };
}

/** Migrate a justfile read alone; each finding names its `file:line`. */
export function migrateJustfile(text: string, file: string): CommandMigration {
  const source = singleSource(file, text);
  return migrateJustPart(source, file, justFindings(source).get(file) ?? []);
}
