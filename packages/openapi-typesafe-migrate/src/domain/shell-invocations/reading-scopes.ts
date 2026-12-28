import { commandRoles } from "../command-roles.js";
import { ASSIGNMENT_RE, argumentAssignments, shellAssignments } from "../shell-assignments.js";
import {
  type AndOrList,
  type Command,
  type CommandList,
  type CompoundCommand,
  hasCommands,
  type Pipeline,
} from "../shell-parser/shell-ast.js";
import { SHELLS } from "../shell-scripts.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { CommandScope, ShellEnvironment } from "./command-scopes.js";
import { readingAfterExec } from "./env-file-readings.js";
import type { Found, Reading } from "./found-invocations.js";
import type { NestedScript } from "./nested-scripts.js";
import { functionBody } from "./reading-flow.js";
import { placeOf } from "./script-text.js";

/**
 * The scopes that the InvocationFinder reads commands in (command-scopes.ts): each new scope
 * starts with commands that run on every path from its start.
 */

/** What a reading starts in a new scope. */
type ScopeStart = Pick<Reading, "scope" | "isGuarded">;

const scopeOf = (found: Found, reading: Reading): CommandScope => reading.scope ?? found.scope;

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const EVAL = "eval";
const PATH_SEPARATOR = "/";

/** What the command whose words hold a script says of how it runs that script. */
export interface NestedCommand {
  /** Whether it is `eval`, whose text runs in the same shell. */
  readonly isEval: boolean;
  /** The names it gives a second shell it starts (command-scopes.ts). */
  readonly environment: ShellEnvironment;
}

export const NO_COMMAND: NestedCommand = { isEval: false, environment: new Map() };

/** The names a command gives the shell it starts: its own assignments and `env`'s. */
function shellEnvironment(words: ShellCommand, program: number | undefined): ShellEnvironment {
  const shell = program === undefined ? "" : words[program]?.value.split(PATH_SEPARATOR).at(-1);
  if (program === undefined || !SHELLS.has(shell ?? "")) {
    return NO_COMMAND.environment;
  }
  const before = words.slice(0, program);
  const assignments = [...shellAssignments(before), ...argumentAssignments(before)];
  const environment = new Map<string, number | undefined>();
  for (const { name, word, isAppend } of assignments) {
    if (ASSIGNMENT_RE.test(word.raw)) {
      environment.set(name, isAppend ? undefined : word.start);
    }
  }
  return environment;
}

/** What a command says of the scripts its words hold. */
export function nestedCommand(words: ShellCommand): NestedCommand {
  const { program } = commandRoles(words);
  const isEval = program !== undefined && words[program]?.value === EVAL;
  return { isEval, environment: shellEnvironment(words, program) };
}

/** The programs that end the shell or the function there, so no command after them runs. */
const ENDING_PROGRAMS: ReadonlySet<string> = new Set(["exit", "return"]);

/** A program that fails, which ends the shell where `set -e` is on. */
const FAILING_PROGRAM = "false";
const SET = "set";
const ERREXIT = "errexit";
const SHORT_ON_RE = /^-[A-Za-z]*e/;
const SHORT_OFF_RE = /^\+[A-Za-z]*e/;
const LONG_ON = "-o";
const LONG_OFF = "+o";

/**
 * Whether `set -e` is on after a command: `set -e`, `set -eu` or `set -o errexit` turn it
 * on, the same with `+` turn it off; any other command keeps it as it was.
 */
export function errexitAfter(text: string, command: Command, isOn: boolean): boolean {
  const words = command.kind === "simple" ? command.words : [];
  const values = words.map((word) => text.slice(word.span.start, word.span.end));
  if (values[0] !== SET) {
    return isOn;
  }
  let state = isOn;
  values.slice(1).forEach((value, index) => {
    const isLong = values[index + 2] === ERREXIT;
    state = SHORT_ON_RE.test(value) || (value === LONG_ON && isLong) ? true : state;
    state = SHORT_OFF_RE.test(value) || (value === LONG_OFF && isLong) ? false : state;
  });
  return state;
}

/**
 * The reading after one and-or list of a list: `set -e` on every path of it holds for the
 * commands after it, and a bare `exec >> "$GITHUB_ENV"` sends their output to that file.
 */
export function readingAfter(reading: Reading, andOr: AndOrList): Reading {
  // A list that `&` ends changes its own subshell only (`set -e &`, `exec > f &`).
  if (andOr.isBackground === true) {
    return reading;
  }
  // Only a list of one pipeline of one command runs on every path.
  const [only] = andOr.pipelines.length === 1 ? (andOr.pipelines[0]?.commands ?? []) : [];
  const isErrexit = reading.isErrexit === true;
  const after = only === undefined ? isErrexit : errexitAfter(reading.script.text, only, isErrexit);
  const current = after === isErrexit ? reading : { ...reading, isErrexit: after };
  return readingAfterExec(current, only);
}

/**
 * Whether a list ends with `exit` or `return` on every path through it, or with `false`
 * where `set -e` is on (`isErrexit`).
 */
function isEndingList(text: string, list: CommandList, isErrexit = false): boolean {
  const [pipeline, ...others] = list.at(-1)?.pipelines ?? [];
  const [command, ...piped] = pipeline?.commands ?? [];
  if (others.length > 0 || piped.length > 0 || command?.kind !== "simple") {
    return false;
  }
  const first = command.words[0];
  const program = first === undefined ? "" : text.slice(first.span.start, first.span.end);
  // `! false` succeeds, so `set -e` goes on past it.
  const isFailing = program === FAILING_PROGRAM && pipeline?.isNegated !== true;
  return ENDING_PROGRAMS.has(program) || (isErrexit && isFailing);
}

/**
 * The reading of a pipeline after `&&` or `||`, which may run or not. A group that ends with
 * `exit` or `return` (`[ -z "$1" ] || { FLAGS=$1; exit 0; }`) is a branch that ends: the code
 * after it runs only where the group did not.
 */
export function guardedReading(found: Found, reading: Reading, pipeline: Pipeline): Reading {
  const guarded = { ...reading, isConditional: true, isGuarded: true };
  const [command, ...piped] = pipeline.commands;
  if (command?.kind !== "group" || piped.length > 0) {
    return guarded;
  }
  if (!isEndingList(reading.script.text, command.body)) {
    return guarded;
  }
  return { ...guarded, scope: { kind: "branch", parent: scopeOf(found, reading), isEnding: true } };
}

/** The scope of one list of a compound command: a group runs where it is, in its scope. */
export function listScope(
  found: Found,
  reading: Reading,
  command: CompoundCommand,
  list: CommandList,
): ScopeStart {
  if (command.kind === "group") {
    return {};
  }
  const parent = scopeOf(found, reading);
  if (command.kind === "subshell") {
    return { scope: { kind: "subshell", parent }, isGuarded: false };
  }
  if (command.kind === "loop" || command.kind === "for") {
    const { end } = placeOf(reading.script, command.span);
    return { scope: { kind: "loop", parent, end }, isGuarded: false };
  }
  // `set -e` does not end the shell where the condition of an `if` fails.
  const isCondition =
    command.kind === "if" && command.branches.some((one) => one.condition === list);
  const isEnding = isEndingList(reading.script.text, list, reading.isErrexit && !isCondition);
  return { scope: isEnding ? { kind: "branch", parent, isEnding } : { kind: "branch", parent } };
}

/** Whether `list` is the condition of an `if` branch or of a `while` or `until` loop. */
function isConditionList(command: CompoundCommand, list: CommandList): boolean {
  if (command.kind === "if") {
    return command.branches.some((branch) => branch.condition === list);
  }
  return command.kind === "loop" && command.condition === list;
}

/** A test mark for the commands of a condition list (`Invocation.isTest`), none for others. */
export const conditionTest = (command: CompoundCommand, list: CommandList): Partial<Reading> =>
  isConditionList(command, list) ? { isTest: true } : {};

/**
 * The reading of the pipeline at `index` of an and-or list: one after `&&` or `||` may run or
 * not, and one before them is a test, whose status decides what runs after it.
 */
export function pipelineReading(
  found: Found,
  start: Reading,
  andOr: AndOrList,
  index: number,
): Reading {
  const pipeline = andOr.pipelines[index];
  const guarded =
    index === 0 || pipeline === undefined || !hasCommands(pipeline)
      ? start
      : guardedReading(found, start, pipeline);
  return index < andOr.pipelines.length - 1 ? { ...guarded, isTest: true } : guarded;
}

/** The scope of each part of a pipeline of several commands: bash runs each in a subshell. */
export const stageScope = (found: Found, reading: Reading): ScopeStart => ({
  scope: { kind: "subshell", parent: scopeOf(found, reading) },
  isGuarded: false,
});

/**
 * The reading an and-or list starts in: one that `&` ends runs in a subshell, in the background,
 * so what it defines or sets stays in it.
 */
export const listReading = (found: Found, reading: Reading, andOr: AndOrList): Reading =>
  andOr.isBackground === true
    ? { ...reading, isSubshell: true, ...stageScope(found, reading) }
    : reading;

/** The reading of a function's body, in its scope; a coproc's body runs in a subshell. */
export function functionReading(
  found: Found,
  reading: Reading,
  name: string | undefined,
  body: Command,
): Reading {
  const parent = scopeOf(found, reading);
  const span = placeOf(reading.script, body.span);
  // The guard of the definition stays on its scope; the body itself runs unguarded when called.
  const guard = reading.isGuarded === true ? { isGuarded: true } : {};
  const scope: CommandScope =
    name === undefined
      ? { kind: "subshell", parent }
      : { kind: "function", parent, name, span, ...guard };
  return { ...functionBody(reading, name, body), scope, isGuarded: false };
}

/**
 * The scope of a script inside a word: `$(…)`, `<(…)` and a backquote run in a subshell, a
 * second shell's script in a shell of its own, eval's text in the same shell, as a branch: it
 * may set any name, and runs or not as its words say. A variable's value runs where it is
 * expanded, in a subshell at most. The words of an expansion stay in the scope of their command.
 */
export function nestedScope(
  found: Found,
  reading: Reading,
  nested: NestedScript,
  command: NestedCommand,
): ScopeStart {
  const parent = scopeOf(found, reading);
  const { environment } = command;
  if (nested.kind === "span" && nested.isShellScript === true) {
    return { scope: { kind: "shell", parent, environment }, isGuarded: false };
  }
  if (nested.kind === "part") {
    return nested.part.kind === "subst"
      ? { scope: { kind: "subshell", parent }, isGuarded: false }
      : {};
  }
  if (nested.kind !== "derived") {
    return {};
  }
  const isOwnText = nested.backquote === undefined;
  if (command.isEval && isOwnText) {
    return { scope: { kind: "branch", parent }, isGuarded: false };
  }
  const scope: CommandScope =
    isOwnText && nested.sink?.kind === "run"
      ? { kind: "shell", parent, environment }
      : { kind: "subshell", parent };
  return { scope, isGuarded: false };
}

/** The line of input `select` sets on each round, beside its own name. */
const SELECT_REPLY = "REPLY";

/**
 * Adds the name a `for` or `select` loop sets, from words only the run knows, and REPLY, which
 * `select` sets to the line it reads.
 */
export function addLoopVariable(found: Found, reading: Reading, command: CompoundCommand): void {
  if (command.kind !== "for") {
    return;
  }
  const name = reading.script.text.slice(command.name.span.start, command.name.span.end);
  const { start } = placeOf(reading.script, command.name.span);
  const { end } = placeOf(reading.script, command.span);
  const scope = scopeOf(found, reading);
  if (NAME_RE.test(name)) {
    const items = { text: reading.script.text, words: command.items };
    found.loopVariables.push({ name, offset: start, scope, end, items });
  }
  if (command.keyword === "select") {
    found.loopVariables.push({ name: SELECT_REPLY, offset: start, scope, end, isInput: true });
  }
}
