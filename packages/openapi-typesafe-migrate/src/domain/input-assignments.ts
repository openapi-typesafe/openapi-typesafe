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
  readonly operands: "all" | "second" | "last";
  /** The variable it sets when no operand names one. */
  readonly fallback?: string;
}

const MAPFILE: InputSetter = { withArgument: "dnOsuCc", operands: "last", fallback: "MAPFILE" };
const INPUT_SETTERS: ReadonlyMap<string, InputSetter> = new Map([
  ["read", { withArgument: "adinNptu", nameOption: "a", operands: "all", fallback: "REPLY" }],
  ["getopts", { withArgument: "", operands: "second" }],
  ["mapfile", MAPFILE],
  ["readarray", MAPFILE],
]);
const WRAPPERS: ReadonlySet<string> = new Set(["builtin", "command"]);
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const OPTION = "-";
const END_OF_OPTIONS = "--";

/** The names an option word gives, and whether it takes the next word as its argument. */
function optionNames(word: string, setter: InputSetter): { names: string[]; takesNext: boolean } {
  const names: string[] = [];
  for (let at = 1; at < word.length; at++) {
    const letter = word[at] as string;
    if (setter.withArgument.includes(letter)) {
      const rest = word.slice(at + 1);
      if (letter === setter.nameOption && rest !== "") {
        names.push(rest);
      }
      return { names, takesNext: rest === "" };
    }
  }
  return { names, takesNext: false };
}

/** The variables one input builtin sets, from its words after the program. */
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
      const option = optionNames(word, setter);
      names.push(...option.names);
      if (option.takesNext) {
        index += 1;
        const letter = word.at(-1);
        if (letter === setter.nameOption && words[index] !== undefined) {
          names.push(words[index] as string);
        }
      }
    }
  }
  const named = { all: operands, second: operands.slice(1, 2), last: operands.slice(-1) }[
    setter.operands
  ];
  const all = [...names, ...named];
  const fallback = all.length === 0 && setter.fallback !== undefined ? [setter.fallback] : [];
  return [...all, ...fallback].filter((name) => NAME_RE.test(name));
}

/** The variables that a command sets from its input (above), past `builtin` and `command`. */
export function inputAssignments(command: ShellCommand): string[] {
  const values = command.map((word) => word.value);
  let program = 0;
  while (WRAPPERS.has(values[program] ?? "")) {
    program += 1;
  }
  const setter = INPUT_SETTERS.get(values[program] ?? "");
  return setter === undefined ? [] : setNames(setter, values.slice(program + 1));
}
