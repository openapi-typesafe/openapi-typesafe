import type { Finding } from "./argument-findings.js";
import { type CommandMigration, textFindings } from "./command-migration.js";
import { type HeldValue, withHeldValues } from "./exported-values.js";
import type { FileVariables } from "./file-variables.js";
import {
  appendedLiteralsOf,
  concatenationOperands,
  firstOperandDefinition,
  heldLiterals,
  isFirstPartProgram,
  type JustOperand,
  stringRunsGenerator,
} from "./just-concatenations.js";
import { expressionAt, interpolationsOf, type JustLiteral } from "./just-expressions.js";
import { justfileVariables, recipeVariablesOf } from "./just-file-variables.js";
import {
  type ParameterDefault,
  type RecipeHeader,
  recipeHeaders,
} from "./just-recipe-parameters.js";
import { justScripts, literalScript } from "./just-scripts.js";
import {
  isWindowsRecipeShell,
  otherProgramRecipes,
  type RecipeProgram,
  shellScriptBodies,
} from "./just-shebang-recipes.js";
import { justVariableValues } from "./just-variable-values.js";
import { justfileSystems, recipeScriptReads } from "./justfile-file-system.js";
import { keptInSpans } from "./linked-renames.js";
import { otherProgramFindings } from "./other-programs.js";
import { type EmbeddedRead, embeddedFindings } from "./shell-policy/embedded-findings.js";
import type { EmbeddedScript } from "./source/embedded-script.js";
import { sourceOffset } from "./source/source-map.js";
import type { Span } from "./source/span.js";
import { spanCover } from "./source/span-cover.js";
import { applyTextEdits } from "./text-edits.js";
import { lineLocator } from "./text-lines.js";
import type { CallerFlags } from "./variable-flag-steps.js";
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

/** An assignment at the start of a line: `gen := …`, also `export gen := …`. */
const ASSIGNMENT_RE = /^(export[ \t]+)?([A-Za-z_][A-Za-z0-9_-]*)[ \t]*:=[ \t]*/gm;
/** `set export` (also `:= true`): every variable and parameter reaches the recipes' shell. */
const SET_EXPORT_RE = /^set[ \t]+export(?:[ \t]*:=[ \t]*true)?[ \t]*(?:#.*)?$/m;
/** A value that is the name of another variable. */
const NAME_VALUE_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** An assignment of a justfile: the variable, its value as written, and their places. */
interface Assignment {
  readonly name: string;
  readonly isExported: boolean;
  /** The value as written, without a comment after it. */
  readonly value: string;
  readonly start: number;
  readonly valueStart: number;
  readonly end: number;
  readonly literals: readonly JustLiteral[];
  /** The parts of a value that joins strings and names with `+`, else undefined. */
  readonly operands: readonly JustOperand[] | undefined;
}

function assignmentsOf(text: string): Assignment[] {
  return [...text.matchAll(ASSIGNMENT_RE)].map((match) => {
    const valueStart = match.index + match[0].length;
    const { literals, end } = expressionAt(text, valueStart);
    const value = text.slice(valueStart, end).trim();
    const name = match[2] as string;
    const operands = concatenationOperands(text, { start: valueStart, end, literals });
    const isExported = match[1] !== undefined;
    const start = match.index;
    return { name, isExported, value, start, valueStart, end, literals, operands };
  });
}

/** An assignment as the expression of its value. */
const valueExpression = ({ name, valueStart, end, literals }: Assignment) => ({
  name,
  start: valueStart,
  end,
  literals,
});

/** The literal that is the whole value, or undefined for another expression. */
function onlyString({ value, literals }: Assignment): JustLiteral | undefined {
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
function assignmentDefinitions(assignment: Assignment): ProgramDefinition[] {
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

/** The names that reach the shell of a recipe: all with `set export`, else the exported ones. */
function exportedNames(
  text: string,
  assignments: readonly Assignment[],
  defaults: readonly ParameterDefault[],
): ReadonlySet<string> {
  const isAll = SET_EXPORT_RE.test(text);
  const names = [...assignments, ...defaults].filter((found) => isAll || found.isExported);
  return new Set(names.map((found) => found.name));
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
  readonly assignments: readonly Assignment[];
  readonly headers: readonly RecipeHeader[];
  readonly defaults: readonly ParameterDefault[];
  readonly programs: ReadonlyMap<string, VariableProgram>;
  readonly variables: FileVariables;
  /** The variables a recipe line at an offset sees: its recipe's own parameters. */
  readonly recipeVariables: (offset: number) => FileVariables;
}

/** The hole of an interpolation, which just fills before the shell reads the line. */
const interpolationHole = (start: number, end: number) => ({
  kind: "just-interpolation" as const,
  span: { start, end },
});

/**
 * The embedded scripts of a justfile: its recipe lines and shell shebang recipes, and the
 * literals that become command text (values, parameter defaults, interpolations), each with the
 * file's variables; a string appended to a value gives its words to the value's program.
 */
function justReads(text: string, reads: JustReads): EmbeddedRead[] {
  const { assignments, headers, defaults, programs, variables } = reads;
  const holes = interpolationsOf(text).map(({ start, end }) => interpolationHole(start, end));
  const skipped = [...assignments, ...headers, ...otherProgramRecipes(text, headers)];
  const shellBodies = shellScriptBodies(text, headers);
  const scripts = justScripts(text, { skipped, shellBodies, holes });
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

/** Migrate a justfile; each finding names its `file:line`. */
export function migrateJustfile(
  text: string,
  file: string,
  calledWith?: CallerFlags,
  held: readonly HeldValue[] = [],
): CommandMigration {
  const lineOf = lineLocator(text);
  const assignments = assignmentsOf(text);
  const headers: RecipeHeader[] = recipeHeaders(text);
  const defaults = headers.flatMap((header) => header.defaults);
  const programs = variablePrograms([
    ...assignments.flatMap(assignmentDefinitions),
    ...defaults.flatMap(parameterDefinitions),
  ]);
  const exported = exportedNames(text, assignments, defaults);
  const values = justVariableValues(text, assignments.map(valueExpression), headers);
  const variables = justfileVariables({ values: values.fileValues, programs, exported });
  const recipeVariables = recipeVariablesOf(
    values.assigned,
    headers,
    { programs, exported },
    values.ownValues,
  );
  const locate = (offset: number): string => `${file}:${lineOf(offset)}`;
  const reads = justReads(text, {
    ...{ assignments, headers, defaults, programs, variables, recipeVariables },
  });
  const all = [
    ...embeddedFindings(text, reads, locate, justfileSystems()),
    ...otherProgramSteps(text, otherProgramRecipes(text, headers), locate),
  ];
  // A just call that sets old flags on its command line keeps the lines that paste a value.
  const decided =
    calledWith === undefined
      ? all
      : keptInSpans(all, { text, spans: pastingLines(text) }, calledWith);
  const { edits, changes, manualSteps } = textFindings(withHeldValues(decided, text, held), text);
  return { text: applyTextEdits(text, edits), changes, manualSteps };
}

/** A just interpolation, which may paste a value that a call sets on just's command line. */
const INTERPOLATION = "{{";

/** The spans of the lines that paste a value (above). */
function pastingLines(text: string): Span[] {
  const spans: Span[] = [];
  let start = 0;
  for (const line of text.split("\n")) {
    if (line.includes(INTERPOLATION)) {
      spans.push({ start, end: start + line.length });
    }
    start += line.length + 1;
  }
  return spans;
}
