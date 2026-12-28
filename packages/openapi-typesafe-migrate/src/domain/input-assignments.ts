import { appendAll } from "./list-append.js";
import type { ShellCommand } from "./shell-word-parts.js";

/**
 * The variables that a builtin sets from its input, whose value only the run knows: `read`
 * (POSIX.1-2017 XCU `read`, and bash's `-a` array), `getopts` (XCU `getopts`, its second
 * operand) and bash's `mapfile` / `readarray` (one array, `MAPFILE` by default). A command that
 * expands such a variable may run anything, as one that a value from outside the text sets.
 */

/** How a builtin names the variables it sets: its options that take an argument, and where. */
interface InputSetter {
  /** The options that take the next word (or the rest of their own word) as their argument. */
  readonly withArgument: string;
  /** The option whose argument is a variable it sets, if any. */
  readonly nameOption?: string;
  /** Which operands are names: all of them, the second only, or the last one. */
  readonly operands: "all" | "second" | "last" | "none";
  /** The variable it sets when no operand names one. */
  readonly fallback?: string;
}

const MAPFILE: InputSetter = { withArgument: "dnOsuCc", operands: "last", fallback: "MAPFILE" };
const INPUT_SETTERS: ReadonlyMap<string, InputSetter> = new Map([
  ["read", { withArgument: "adinNptu", nameOption: "a", operands: "all", fallback: "REPLY" }],
  ["getopts", { withArgument: "", operands: "second" }],
  // bash 5.1: `wait -p NAME` sets the job that ended; its operands are jobs.
  ["wait", { withArgument: "p", nameOption: "p", operands: "none" }],
  ["mapfile", MAPFILE],
  ["readarray", MAPFILE],
]);
const WRAPPERS: ReadonlySet<string> = new Set(["builtin", "command"]);
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const OPTION = "-";
const END_OF_OPTIONS = "--";

/**
 * The names an option word gives (its argument, or the `next` word, for the name option), and
 * whether it takes the next word as its argument.
 */
function optionNames(
  word: string,
  next: string | undefined,
  setter: InputSetter,
): { names: string[]; takesNext: boolean } {
  for (let at = 1; at < word.length; at++) {
    const letter = word[at] as string;
    if (setter.withArgument.includes(letter)) {
      const rest = word.slice(at + 1);
      const argument = rest === "" ? next : rest;
      const isName = letter === setter.nameOption && argument !== undefined;
      return { names: isName ? [argument] : [], takesNext: rest === "" };
    }
  }
  return { names: [], takesNext: false };
}

/** The words one input builtin names the variables it sets by, as written. */
function setNames(setter: InputSetter, words: readonly string[]): string[] {
  const names: string[] = [];
  const operands: string[] = [];
  let isOperand = false;
  for (let index = 0; index < words.length; index++) {
    const word = words[index] as string;
    if (isOperand || !word.startsWith(OPTION) || word === OPTION) {
      isOperand = true;
      operands.push(word);
    } else if (word === END_OF_OPTIONS) {
      isOperand = true;
    } else {
      const option = optionNames(word, words[index + 1], setter);
      appendAll(names, option.names);
      index += option.takesNext ? 1 : 0;
    }
  }
  const named = {
    all: operands,
    second: operands.slice(1, 2),
    last: operands.slice(-1),
    none: [],
  }[setter.operands];
  const all = [...names, ...named];
  const fallback = all.length === 0 && setter.fallback !== undefined ? [setter.fallback] : [];
  return [...all, ...fallback];
}

/** The words naming the variables a command sets from its input, past `builtin`, as written. */
export function writtenNames(command: ShellCommand): string[] {
  const values = command.map((word) => word.value);
  let program = 0;
  while (WRAPPERS.has(values[program] ?? "")) {
    program += 1;
  }
  const setter = INPUT_SETTERS.get(values[program] ?? "");
  return setter === undefined ? [] : setNames(setter, values.slice(program + 1));
}

/** The variables that a command sets from its input (above), past `builtin` and `command`. */
export const inputAssignments = (command: ShellCommand): string[] =>
  writtenNames(command).filter((name) => NAME_RE.test(name));

/** A name the run computes: an expansion or a command substitution in it. */
const COMPUTED_RE = /[$`]/;

/**
 * Whether the command sets from its input a variable whose name the run computes (`read "$N"`):
 * it may set any name, so what is known of every name ends there.
 */
export const isComputedInputName = (command: ShellCommand): boolean =>
  writtenNames(command).some((name) => COMPUTED_RE.test(name));
