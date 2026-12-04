import type { Finding } from "./argument-findings.js";
import { type CommandMigration, textFindings } from "./command-migration.js";
import type { FileVariables } from "./file-variables.js";
import {
  appendedLiteralsOf,
  commandLiterals,
  concatenationOperands,
  concatenationText,
  firstOperandDefinition,
  isFirstPartProgram,
  type JustOperand,
  stringRunsGenerator,
} from "./just-concatenations.js";
import { expressionAt, interpolationsOf, type JustLiteral } from "./just-expressions.js";
import { recipeRanks } from "./just-recipe-order.js";
import {
  type ParameterDefault,
  type RecipeHeader,
  recipeHeaders,
} from "./just-recipe-parameters.js";
import { justScripts, literalScript } from "./just-scripts.js";
import {
  otherProgramRecipes,
  type RecipeProgram,
  shellScriptBodies,
} from "./just-shebang-recipes.js";
import { otherProgramFindings } from "./other-programs.js";
import { type EmbeddedRead, embeddedFindings } from "./shell-policy/embedded-findings.js";
import { PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import type { ShellWord } from "./shell-words.js";
import type { EmbeddedScript } from "./source/embedded-script.js";
import { sourceOffset } from "./source/source-map.js";
import { applyTextEdits } from "./text-edits.js";
import { lineLocator } from "./text-lines.js";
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
/**
 * A word that expands one shell variable, after the recipe prefix: an exported variable reaches
 * the shell of a recipe as an environment variable (`$FLAGS`, `${FLAGS}`).
 */
const SHELL_VARIABLE_RE = /^"?\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})"?$/;
/** A value that is the name of another variable. */
const NAME_VALUE_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
/** An interpolation of one variable, after the recipe prefix (`@`, `-`) of the line. */
const VARIABLE_INTERPOLATION_RE = /^\{\{[ \t]*([A-Za-z_][A-Za-z0-9_-]*)[ \t]*\}\}$/;
const BLANK = " ";

/** An assignment of a justfile: the variable, its value as written, and their places. */
interface Assignment {
  readonly name: string;
  readonly isExported: boolean;
  /** The value as written, without a comment after it. */
  readonly value: string;
  readonly start: number;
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
    return { name, isExported, value, start: match.index, end, literals, operands };
  });
}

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

/** The text an assignment gives its variable: a string's contents, or the value as written. */
function assignmentText(assignment: Assignment): string {
  const { operands } = assignment;
  return operands === undefined
    ? (onlyString(assignment)?.content ?? assignment.value)
    : concatenationText(operands);
}

/** The text a parameter default may give its variable: the contents of its literals. */
const defaultValue = ({ literals }: ParameterDefault): string =>
  literals.map((literal) => literal.content).join(BLANK);

/**
 * The values of the variables, for an argument that expands one (`{{flags}}`): each assignment,
 * and each parameter default (`*flags='-it'`), joined when a name has several.
 */
function variableValues(
  assignments: readonly Assignment[],
  defaults: readonly ParameterDefault[],
): Map<string, string> {
  const values = new Map<string, string>();
  const named = [
    ...assignments.map((found) => ({ ...found, value: assignmentText(found) })),
    ...defaults.map((found) => ({ name: found.name, value: defaultValue(found) })),
  ];
  for (const { name, value } of named) {
    values.set(name, [values.get(name), value].join(BLANK).trim());
  }
  return values;
}

/**
 * The program of a word with interpolations that are not one variable: one whose strings may run
 * the generator (`{{ env_var_or_default("GEN", "npx openapi-typescript") }}`) may also run another.
 */
function computedProgram(written: string): VariableProgram | undefined {
  const literals = interpolationsOf(written).flatMap((interpolation) => interpolation.literals);
  return literals.some(stringRunsGenerator) ? "generator-or-other" : undefined;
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

/** The variable that a word expands: an interpolation, or an exported shell variable. */
function expandedName(written: string, exported: ReadonlySet<string>): string | undefined {
  const interpolated = VARIABLE_INTERPOLATION_RE.exec(written)?.[1];
  const match = SHELL_VARIABLE_RE.exec(written);
  const shellName = match === null ? undefined : (match[1] ?? match[2]);
  return (
    interpolated ?? (shellName !== undefined && exported.has(shellName) ? shellName : undefined)
  );
}

/** What a justfile knows about its variables: their values, programs and exported names. */
interface JustVariables {
  readonly values: ReadonlyMap<string, string>;
  readonly programs: ReadonlyMap<string, VariableProgram>;
  readonly exported: ReadonlySet<string>;
}

/** The variables of a justfile, read from its assignments and recipe parameters. */
function justfileVariables({ values, programs, exported }: JustVariables): FileVariables {
  const nameAt = (word: ShellWord) => expandedName(word.raw, exported);
  return {
    programAt: (word) => {
      const name = nameAt(word);
      const found = name === undefined ? computedProgram(word.raw) : programs.get(name);
      return found === undefined ? undefined : { written: word.raw, program: found };
    },
    referenceAt: (word) => {
      const name = nameAt(word);
      const value = name === undefined ? undefined : values.get(name);
      const reader = PARSED_COMMAND_READER;
      return value === undefined ? undefined : { written: word.raw, value, reader };
    },
  };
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
}

/**
 * The embedded scripts of a justfile: its recipe lines and shell shebang recipes, and the
 * literals that become command text (values, parameter defaults, interpolations), each with the
 * file's variables; a string appended to a value gives its words to the value's program.
 */
function justReads(text: string, reads: JustReads): EmbeddedRead[] {
  const { assignments, headers, defaults, programs, variables } = reads;
  const holes = interpolationsOf(text).map((found) => ({
    kind: "just-interpolation" as const,
    span: { start: found.start, end: found.end },
  }));
  const skipped = [...assignments, ...headers, ...otherProgramRecipes(text, headers)];
  const shellBodies = shellScriptBodies(text, headers);
  const scripts = justScripts(text, { skipped, shellBodies, holes });
  const recipeLiterals = scripts.length === 0 ? [] : interpolatedLiterals(text, skipped);
  const literals = [
    ...commandLiterals(assignments),
    ...defaults.flatMap((found) => found.literals),
    ...recipeLiterals,
  ];
  const appended = appendedLiteralsOf(assignments, programs).map(({ literal, program }) => ({
    script: literalScript(text, literal),
    variables,
    appendedTo: program,
  }));
  return [
    ...recipeScriptReads(text, headers, scripts).map((read) => ({ ...read, variables })),
    ...literals.map((literal) => ({ script: literalScript(text, literal), variables })),
    ...appended,
  ];
}

/** The one file system that the recipes of a justfile share. */
const JUSTFILE_FILE_SYSTEM = "justfile";

/**
 * The scripts of the recipes, in the order the recipes run (just-recipe-order.ts), each in the
 * file system of the justfile, so a file that one recipe writes is there for the later ones.
 */
function recipeScriptReads(
  text: string,
  headers: readonly RecipeHeader[],
  scripts: readonly EmbeddedScript[],
): EmbeddedRead[] {
  const rankOf = recipeRanks(text, headers);
  const ranked = scripts.map((script) => ({ script, rank: rankOf(sourceOffset(script.map, 0)) }));
  return ranked
    .sort((left, right) => (left.rank ?? -1) - (right.rank ?? -1))
    .map(({ script }) => ({ script, fileSystem: JUSTFILE_FILE_SYSTEM }));
}

/** The literals of the interpolations of recipe lines: not of the text that just reads. */
function interpolatedLiterals(text: string, skipped: readonly { start: number; end: number }[]) {
  const isSkipped = (offset: number): boolean =>
    skipped.some((span) => span.start <= offset && offset < span.end);
  return interpolationsOf(text)
    .filter((found) => !isSkipped(found.start))
    .flatMap((found) => found.literals);
}

/** Migrate a justfile; each finding names its `file:line`. */
export function migrateJustfile(text: string, file: string): CommandMigration {
  const lineOf = lineLocator(text);
  const assignments = assignmentsOf(text);
  const headers: RecipeHeader[] = recipeHeaders(text);
  const defaults = headers.flatMap((header) => header.defaults);
  const programs = variablePrograms([
    ...assignments.flatMap(assignmentDefinitions),
    ...defaults.flatMap(parameterDefinitions),
  ]);
  const variables = justfileVariables({
    values: variableValues(assignments, defaults),
    programs,
    exported: exportedNames(text, assignments, defaults),
  });
  const locate = (offset: number): string => `${file}:${lineOf(offset)}`;
  const reads = justReads(text, { assignments, headers, defaults, programs, variables });
  const { edits, changes, manualSteps } = textFindings([
    ...embeddedFindings(text, reads, locate),
    ...otherProgramSteps(text, otherProgramRecipes(text, headers), locate),
  ]);
  return { text: applyTextEdits(text, edits), changes, manualSteps };
}
