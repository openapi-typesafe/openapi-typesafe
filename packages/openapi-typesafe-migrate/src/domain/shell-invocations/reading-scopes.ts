import { commandRoles } from "../command-roles.js";
import type { Command, CompoundCommand } from "../shell-parser/shell-ast.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { CommandScope } from "./command-scopes.js";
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

/** Whether a command is `eval`, whose text runs in the same shell. */
export function isEvalCommand(words: ShellCommand): boolean {
  const { program } = commandRoles(words);
  return program !== undefined && words[program]?.value === EVAL;
}

/** The scope of one list of a compound command: a group runs where it is, in its scope. */
export function listScope(found: Found, reading: Reading, command: CompoundCommand): ScopeStart {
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
  return { scope: { kind: "branch", parent }, isGuarded: false };
}

/** The scope of each part of a pipeline of several commands: bash runs each in a subshell. */
export const stageScope = (found: Found, reading: Reading): ScopeStart => ({
  scope: { kind: "subshell", parent: scopeOf(found, reading) },
  isGuarded: false,
});

/** The reading of a function's body, in its scope; a coproc's body runs in a subshell. */
export function functionReading(
  found: Found,
  reading: Reading,
  name: string | undefined,
  body: Command,
): Reading {
  const parent = scopeOf(found, reading);
  const span = placeOf(reading.script, body.span);
  const scope: CommandScope =
    name === undefined ? { kind: "subshell", parent } : { kind: "function", parent, name, span };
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
  isEval: boolean,
): ScopeStart {
  const parent = scopeOf(found, reading);
  if (nested.kind === "part") {
    return nested.part.kind === "subst"
      ? { scope: { kind: "subshell", parent }, isGuarded: false }
      : {};
  }
  if (nested.kind !== "derived") {
    return {};
  }
  const isOwnText = nested.backquote === undefined;
  const isShell = isOwnText && nested.sink?.kind === "run";
  const kind = isEval && isOwnText ? "branch" : isShell ? "shell" : "subshell";
  return { scope: { kind, parent }, isGuarded: false };
}

/** Adds the name a `for` or `select` loop sets, from words only the run knows. */
export function addLoopVariable(found: Found, reading: Reading, command: CompoundCommand): void {
  if (command.kind !== "for") {
    return;
  }
  const name = reading.script.text.slice(command.name.span.start, command.name.span.end);
  if (NAME_RE.test(name)) {
    const { start } = placeOf(reading.script, command.name.span);
    found.loopVariables.push({ name, offset: start, scope: scopeOf(found, reading) });
  }
}
