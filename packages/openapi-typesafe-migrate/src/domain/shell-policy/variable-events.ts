import { commandRoles } from "../command-roles.js";
import { inputAssignments } from "../input-assignments.js";
import { ASSIGNMENT_RE, DECLARATION_BUILTINS, shellAssignments } from "../shell-assignments.js";
import type { CommandScope, LoopVariable } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { SHELLS } from "../shell-scripts.js";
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

/** An export of a name (`export F`, `declare -x F`), or its end (`export -n F`, `unset F`). */
interface ExportFields {
  readonly name: string;
  readonly at: number;
  readonly scope: CommandScope;
  readonly isSure: boolean;
}

export type ExportEvent =
  | (ExportFields & { readonly kind: "export" })
  | (ExportFields & { readonly kind: "unexport" });

export type VariableEvent = SetEvent | EndEvent | SourceEvent | CallEvent | ExportEvent;

/** Programs that run another file in the same shell, so it may set any variable. */
const SOURCE_PROGRAMS: ReadonlySet<string> = new Set(["source", "."]);
const EVAL = "eval";
/** Text an eval reads that the run gives: an expansion or a backquote. */
const OPEN_TEXT_RE = /[$`]/;
/** The builtins that set a variable of the function they run in, unless `-g` says global. */
const LOCAL_BUILTINS: ReadonlySet<string> = new Set(["local", "declare", "typeset"]);
const GLOBAL_OPTION_RE = /^-[A-Za-z]*g/;
const PRINTF = "printf";
const EXPORT = "export";
const UNSET = "unset";
const EXPORT_BUILTINS: ReadonlySet<string> = new Set(["declare", "typeset", "local"]);
const UNEXPORT_OPTION = "-n";
const EXPORT_OPTION_RE = /^-[A-Za-z]*x/;
const NOT_EXPORT_OPTION_RE = /^\+[A-Za-z]*x/;
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*/;
const OPTION_RE = /^[-+]/;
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

/** Whether a command exports its names, ends their export, or neither. */
function exportKind(words: ShellCommand, program: number): ExportEvent["kind"] | undefined {
  const value = words[program]?.value ?? "";
  const options = words.slice(program + 1).map((word) => word.value);
  if (value === UNSET || (value === EXPORT && options.includes(UNEXPORT_OPTION))) {
    return "unexport";
  }
  if (
    value === EXPORT ||
    (EXPORT_BUILTINS.has(value) && options.some((option) => EXPORT_OPTION_RE.test(option)))
  ) {
    return "export";
  }
  return EXPORT_BUILTINS.has(value) && options.some((option) => NOT_EXPORT_OPTION_RE.test(option))
    ? "unexport"
    : undefined;
}

/** The exports a command gives its names, each at the command. */
function exportEvents(invocation: Invocation, program: number | undefined): ExportEvent[] {
  const { words, scope, isOnEveryPath } = invocation;
  const kind = program === undefined ? undefined : exportKind(words, program);
  if (kind === undefined || program === undefined) {
    return [];
  }
  const at = words[0]?.start ?? 0;
  return words
    .slice(program + 1)
    .filter((word) => !OPTION_RE.test(word.value))
    .flatMap((word) => NAME_RE.exec(word.value)?.[0] ?? [])
    .map((name) => ({ kind, name, at, scope, isSure: isOnEveryPath }));
}

/**
 * The names a command gives a second shell it starts in its environment only
 * (`FLAGS=-it sh -c …`, `env FLAGS=-it bash -c …`): the tool does not read them as values of
 * the shell's variables, so they end what is known of the names.
 */
function shellEnvironmentNames(words: ShellCommand, program: number | undefined): string[] {
  const shell = program === undefined ? "" : (words[program]?.value.split("/").at(-1) ?? "");
  if (!SHELLS.has(shell)) {
    return [];
  }
  return words.slice(0, program).flatMap((word) => ASSIGNMENT_RE.exec(word.raw)?.[1] ?? []);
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
  const ends = [
    ...inputAssignments(words),
    ...printfNames(words, program ?? -1),
    ...shellEnvironmentNames(words, program),
  ];
  events.push(...ends.map((name) => ({ kind: "end", name, at, scope }) as const));
  const callee = program === undefined ? undefined : words[program]?.value;
  if (callee !== undefined && functions.has(callee)) {
    events.push({ kind: "call", callee, at, scope, isSure: invocation.isOnEveryPath });
  }
  events.push(...setEvents(invocation, program), ...exportEvents(invocation, program));
  return events;
}

/** The end that a loop's name gets where the loop is written. */
export const loopEvent = ({ name, offset, scope }: LoopVariable): EndEvent => ({
  kind: "end",
  name,
  at: offset,
  scope,
});
