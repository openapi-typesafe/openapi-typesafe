import { writtenNames } from "../input-assignments.js";
import { appendAll } from "../list-append.js";
import { shellAssignments } from "../shell-assignments.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellCommand } from "../shell-word-parts.js";
import { isOpenEval } from "./builtin-replacements.js";
import { isReferenceDeclaration } from "./open-names.js";
import { arithmeticWrites } from "./word-writes.js";
import {
  COMPUTED_RE,
  operandsOf,
  optionsOf,
  variableOf,
  variablesOf,
  type WriteContext,
  type Writes,
} from "./write-collector.js";

/**
 * What each builtin of bash 5 writes when it runs as itself (ADR-048, seventh review of stage
 * 1): one entry per builtin, so a builtin nobody read is a gap a test finds, not one that
 * silently writes nothing. `nothing` is stated on purpose; `state` writes no variable here but
 * changes what other readers follow (positional parameters, traps, aliases, builtins), so a
 * program the run names with such a value is not read as an external program.
 */

/** A builtin as it runs in one command. */
export interface BuiltinCommand {
  readonly invocation: Invocation;
  readonly program: number;
  readonly context: WriteContext;
  readonly writes: Writes;
}

/** What a builtin writes, added to the collector. */
export type BuiltinWriter = (command: BuiltinCommand) => void;

/** A builtin that writes no variable of the shell. */
export const NOTHING: BuiltinWriter = () => undefined;
/** A builtin that writes no variable itself but changes state other readers follow (above). */
export const STATE: BuiltinWriter = () => undefined;

const ASSIGN = "=";
const APPEND_MARK = "+";
const LOCAL = "local";
const END_OF_OPTIONS = "--";
const OPTION = "-";
const LOCAL_BUILTINS: ReadonlySet<string> = new Set(["local", "declare", "typeset"]);
const GLOBAL_OPTION_RE = /^-[A-Za-z]*g/;
/** `export -f`, `declare -f`: the operands are functions, not variables. */
const FUNCTION_OPTION_RE = /^-[A-Za-z]*[fF]/;
const UNSET_REFERENCE_RE = /^-[A-Za-z]*n/;
const PRINTF_NAME_OPTION = "-v";
const GETOPTS_NAMES = ["OPTARG", "OPTIND"];
const FOLDER_NAMES = ["PWD", "OLDPWD"];
const STACK_NAMES = ["PWD", "OLDPWD", "DIRSTACK"];
const DIRSTACK = ["DIRSTACK"];
/** The options of `mapfile` that take an argument, `-C` its callback. */
const MAPFILE_ARGUMENTS = "dnOsuCc";
/** The options of `compgen` that take an argument: `-F`, `-C` run code, `-V` names an array. */
const COMPGEN_ARGUMENTS = "oAGWFCXPSV";
const LIST_ONLY_RE = /^-[A-Za-z]*l/;
const RUNS_COMMAND_RE = /^-[A-Za-z]*x/;

/** The name a declaration operand assigns (`v` of `v=x`, `v+=x`, `a[0]=x`), as written. */
function assignedName(value: string): string {
  const before = value.split(ASSIGN)[0] ?? "";
  return before.endsWith(APPEND_MARK) ? before.slice(0, -1) : before;
}

/** The writes of `export`, `readonly`, `local`, `declare`, `typeset` (command-writes.ts). */
function declarationWrites({ invocation: { words }, program, writes }: BuiltinCommand): void {
  if (optionsOf(words, program).some((option) => FUNCTION_OPTION_RE.test(option))) {
    return;
  }
  if (isReferenceDeclaration(words)) {
    const declared = operandsOf(words, program).flatMap(({ value }) => value.split(ASSIGN));
    writes.end(declared.flatMap((one) => variableOf(assignedName(one)) ?? []));
    return;
  }
  const written = new Set(shellAssignments(words).map(({ word }) => word));
  appendAll(writes.sets, shellAssignments(words));
  writes.isLocal =
    LOCAL_BUILTINS.has(words[program]?.value ?? "") &&
    !optionsOf(words, program).some((option) => GLOBAL_OPTION_RE.test(option));
  const isLocalBuiltin = words[program]?.value === LOCAL;
  for (const word of operandsOf(words, program).filter((one) => !written.has(one))) {
    const name = word.raw.split(ASSIGN)[0] ?? "";
    if (COMPUTED_RE.test(name)) {
      writes.end(undefined);
    } else if (word.value.includes(ASSIGN)) {
      // The shell unquotes the word into an assignment: `"v+=x"` appends to `v`.
      writes.end(variablesOf([assignedName(word.value)]));
    } else if (isLocalBuiltin && writes.isLocal) {
      // `local v` hides the caller's value: in the function `$v` is empty until a set.
      appendAll(writes.locals, variablesOf([name]) ?? []);
    }
  }
}

/** The names `unset` empties, ends (elements, references), or any name. */
function unsetWrites({ invocation: { words }, program, writes }: BuiltinCommand): void {
  const options = optionsOf(words, program);
  if (options.some((option) => FUNCTION_OPTION_RE.test(option))) {
    return;
  }
  const operands = operandsOf(words, program).map((word) => word.value);
  const names = variablesOf(operands);
  const isReference = options.some((option) => UNSET_REFERENCE_RE.test(option));
  if (names === undefined || isReference) {
    writes.end(names);
    return;
  }
  // An element's unset moves the later elements of `"${a[@]}"`: the array's value is not read.
  appendAll(
    writes.unsets,
    operands.filter((one) => variableOf(one) === one),
  );
  writes.end(operands.flatMap((one) => (variableOf(one) === one ? [] : (variableOf(one) ?? []))));
}

/** The name `printf -v NAME` or `printf -vNAME` sets. */
function printfWrites({ invocation: { words }, program, writes }: BuiltinCommand): void {
  const option = words[program + 1]?.value ?? "";
  const glued = option.startsWith(PRINTF_NAME_OPTION)
    ? [option.slice(PRINTF_NAME_OPTION.length)]
    : [];
  const names = option === PRINTF_NAME_OPTION ? [words[program + 2]?.value ?? ""] : glued;
  writes.end(variablesOf(names));
}

/** The names `let` assigns in its arithmetic. */
function letWrites({ invocation: { words }, program, writes }: BuiltinCommand): void {
  const texts = words.slice(program + 1).map((word) => arithmeticWrites(word.value));
  const isComputed = texts.some((one) => one === undefined);
  writes.end(isComputed ? undefined : texts.flatMap((one) => one ?? []));
}

/** The names `read`, `wait -p`, `mapfile`, `getopts` set from their input (input-assignments). */
function inputWrites({ invocation: { words }, program, writes }: BuiltinCommand): void {
  writes.end(variablesOf(writtenNames(words.slice(program))));
}

/** The names `getopts` sets: its operand's, and OPTARG and OPTIND. */
function getoptsWrites(command: BuiltinCommand): void {
  inputWrites(command);
  command.writes.end(GETOPTS_NAMES);
}

/**
 * The arguments of each option letter of a builtin whose options are `letters` (`-C put`,
 * `-Cput`, `-tC put`), up to its first operand.
 */
function optionArguments(
  words: ShellCommand,
  program: number,
  letters: string,
): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const values = words.slice(program + 1).map((word) => word.value);
  for (let index = 0; index < values.length; index += 1) {
    const word = values[index] ?? "";
    if (word === END_OF_OPTIONS || !word.startsWith(OPTION) || word === OPTION) {
      break;
    }
    const at = [...word.slice(1)].findIndex((letter) => letters.includes(letter)) + 1;
    if (at > 0) {
      const rest = word.slice(at + 1);
      const letter = word[at] as string;
      found.set(letter, [
        ...(found.get(letter) ?? []),
        rest === "" ? (values[index + 1] ?? "") : rest,
      ]);
      index += rest === "" ? 1 : 0;
    }
  }
  return found;
}

/**
 * The writes of `mapfile` and `readarray`: its array, and what its `-C` callback runs, which the
 * shell evaluates with the line appended: a call of a function of the text, or any code.
 */
function mapfileWrites(command: BuiltinCommand): void {
  inputWrites(command);
  const { invocation, program, context, writes } = command;
  const { replacements } = context;
  for (const callback of optionArguments(invocation.words, program, MAPFILE_ARGUMENTS).get("C") ??
    []) {
    const isCall = replacements.isFunction(callback) && !replacements.isAfterUnshown(invocation);
    if (isCall) {
      writes.calls.push(callback);
    } else {
      writes.end(undefined);
    }
  }
}

/** The writes of `compgen`: the array `-V` names; `-F` and `-C` run code, any name. */
function compgenWrites({ invocation: { words }, program, writes }: BuiltinCommand): void {
  const found = optionArguments(words, program, COMPGEN_ARGUMENTS);
  writes.end(found.has("F") || found.has("C") ? undefined : variablesOf(found.get("V") ?? []));
}

/** The writes of a command that `fc` runs again from the history: any name, but for `fc -l`. */
function fcWrites({ invocation: { words }, program, writes }: BuiltinCommand): void {
  writes.end(optionsOf(words, program).some((one) => LIST_ONLY_RE.test(one)) ? [] : undefined);
}

/** The writes of `jobs -x`, which runs its command in the shell: any name. */
function jobsWrites({ invocation: { words }, program, writes }: BuiltinCommand): void {
  writes.end(optionsOf(words, program).some((one) => RUNS_COMMAND_RE.test(one)) ? undefined : []);
}

/** The writes of a source command: none where the caller reads its file, else any name. */
export function sourceWrites({ invocation, context, writes }: BuiltinCommand): void {
  writes.end(context.isReadSource(invocation) ? [] : undefined);
}

const ends =
  (names: readonly string[]): BuiltinWriter =>
  ({ writes }) =>
    writes.end(names);

/** What each builtin of bash 5 writes (above): `compgen -b` of bash 5.3, every one. */
export const BUILTIN_WRITES: ReadonlyMap<string, BuiltinWriter> = new Map<string, BuiltinWriter>([
  ...["export", "readonly", "local", "declare", "typeset"].map(
    (name) => [name, declarationWrites] as const,
  ),
  ["unset", unsetWrites],
  ["printf", printfWrites],
  ["let", letWrites],
  ["read", inputWrites],
  ["wait", inputWrites],
  ["getopts", getoptsWrites],
  ["mapfile", mapfileWrites],
  ["readarray", mapfileWrites],
  ["eval", ({ invocation, writes }) => writes.end(isOpenEval(invocation.words) ? undefined : [])],
  ["source", sourceWrites],
  [".", sourceWrites],
  ["cd", ends(FOLDER_NAMES)],
  ["pushd", ends(STACK_NAMES)],
  ["popd", ends(STACK_NAMES)],
  ["dirs", ends(DIRSTACK)],
  ["compgen", compgenWrites],
  ["fc", fcWrites],
  ["jobs", jobsWrites],
  ...["set", "shift", "trap", "alias", "enable", "builtin", "command"].map(
    (name) => [name, STATE] as const,
  ),
  ...[":", "[", "test", "true", "false", "echo", "pwd", "exit", "return", "break", "continue"].map(
    (name) => [name, NOTHING] as const,
  ),
  ...["bg", "fg", "disown", "kill", "suspend", "logout", "times", "ulimit", "umask", "exec"].map(
    (name) => [name, NOTHING] as const,
  ),
  ...["bind", "caller", "complete", "compopt", "hash", "help", "history", "type", "unalias"].map(
    (name) => [name, NOTHING] as const,
  ),
  ["shopt", NOTHING],
]);

/** Whether a builtin may write a variable or change state when it runs (above). */
export const isWritingBuiltin = (name: string): boolean => {
  const writer = BUILTIN_WRITES.get(name);
  return writer !== undefined && writer !== NOTHING;
};
