import { commandRoles } from "../command-roles.js";
import { inputAssignments } from "../input-assignments.js";
import { DECLARATION_BUILTINS, shellAssignments } from "../shell-assignments.js";
import type { CommandScope, LoopVariable } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellCommand } from "../shell-word-parts.js";

/**
 * What each command of a script says of its variables (variable-reach.ts), at its offset in the
 * Source, in its scope: a set and the values it may give, an end of what is known of a name (its
 * value comes from the run), a source of code the tool does not read (it may set any name), and
 * a call of a function of the text.
 */

/** A set of a name, the offsets of the assignments whose values it may give. */
export interface SetEvent {
  readonly kind: "set";
  readonly name: string;
  readonly at: number;
  readonly scope: CommandScope;
  /** Whether it runs on every path from its scope's start and gives the whole value. */
  readonly isSure: boolean;
  readonly values: readonly number[];
  /** Whether it sets a variable of its function only (`local`, `declare` in a function). */
  readonly isLocal: boolean;
}

export interface EndEvent {
  readonly kind: "end";
  readonly name: string;
  readonly at: number;
  readonly scope: CommandScope;
}

export interface SourceEvent {
  readonly kind: "source";
  readonly at: number;
  readonly scope: CommandScope;
}

export interface CallEvent {
  readonly kind: "call";
  readonly callee: string;
  readonly at: number;
  readonly scope: CommandScope;
  readonly isSure: boolean;
}

export type VariableEvent = SetEvent | EndEvent | SourceEvent | CallEvent;

/** Programs that run another file in the same shell, so it may set any variable. */
const SOURCE_PROGRAMS: ReadonlySet<string> = new Set(["source", "."]);
const EVAL = "eval";
/** Text an eval reads that the run gives: an expansion or a backquote. */
const OPEN_TEXT_RE = /[$`]/;
/** The builtins that set a variable of the function they run in, unless `-g` says global. */
const LOCAL_BUILTINS: ReadonlySet<string> = new Set(["local", "declare", "typeset"]);
const GLOBAL_OPTION_RE = /^-[A-Za-z]*g/;
const PRINTF = "printf";
const PRINTF_NAME_OPTION = "-v";

/** The name `printf -v NAME` or `printf -vNAME` sets from text it formats at run time. */
function printfNames(words: ShellCommand, program: number): string[] {
  if (words[program]?.value !== PRINTF) {
    return [];
  }
  const option = words[program + 1]?.value ?? "";
  if (option === PRINTF_NAME_OPTION) {
    return [words[program + 2]?.value ?? ""].filter(Boolean);
  }
  return option.startsWith(PRINTF_NAME_OPTION) ? [option.slice(PRINTF_NAME_OPTION.length)] : [];
}

/** Whether a command is eval of text the run gives, which may set any name. */
const isOpenEval = (words: ShellCommand, program: number): boolean =>
  words[program]?.value === EVAL &&
  words.slice(program + 1).some((word) => OPEN_TEXT_RE.test(word.raw));

/** Whether a declaration builtin sets a variable of its function: not global by `-g`. */
const isLocalDeclaration = (words: ShellCommand, program: number): boolean =>
  LOCAL_BUILTINS.has(words[program]?.value ?? "") &&
  !words.slice(program + 1).some((word) => GLOBAL_OPTION_RE.test(word.value));

/** The sets of a command that sets variables of its shell: `F=x`, `export F=x`. */
function setEvents(invocation: Invocation, program: number | undefined): SetEvent[] {
  const { words, scope, isOnEveryPath } = invocation;
  if (program !== undefined && !DECLARATION_BUILTINS.has(words[program]?.value ?? "")) {
    return [];
  }
  const isLocal = program !== undefined && isLocalDeclaration(words, program);
  // An append keeps the value before it, so it gives no whole value.
  return shellAssignments(words).map(({ name, word, isAppend }) => {
    const isSure = isOnEveryPath && !isAppend;
    return { kind: "set", name, at: word.start, scope, isSure, values: [word.start], isLocal };
  });
}

/** What one command says of the variables, given the functions the text defines. */
export function commandEvents(
  invocation: Invocation,
  functions: ReadonlySet<string>,
): VariableEvent[] {
  const { words, scope } = invocation;
  const at = words[0]?.start ?? 0;
  const { program } = commandRoles(words);
  const events: VariableEvent[] = [];
  if (SOURCE_PROGRAMS.has(words[0]?.value ?? "") || isOpenEval(words, program ?? -1)) {
    events.push({ kind: "source", at, scope });
  }
  const ends = [...inputAssignments(words), ...printfNames(words, program ?? -1)];
  events.push(...ends.map((name) => ({ kind: "end", name, at, scope }) as const));
  const callee = program === undefined ? undefined : words[program]?.value;
  if (callee !== undefined && functions.has(callee)) {
    events.push({ kind: "call", callee, at, scope, isSure: invocation.isOnEveryPath });
  }
  events.push(...setEvents(invocation, program));
  return events;
}

/** The end that a loop's name gets where the loop is written. */
export const loopEvent = ({ name, offset, scope }: LoopVariable): EndEvent => ({
  kind: "end",
  name,
  at: offset,
  scope,
});
