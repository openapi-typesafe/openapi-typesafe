import { SHELLS } from "./shell-scripts.js";

/**
 * How one command hands a file to a shell (ADR-048, twenty-fourth review). A shell runs the
 * file it is given (`bash ci/cmds.txt`, `sh x.md`) and `source`/`.` run one in the shell
 * itself, whatever the file's extension; a reader passes a file's text on (`cat f | bash`,
 * `sh -c "$(sed -n 2p run.md)"`) to a shell that runs its input or a command line. The caller
 * pairs readers with such shells on one line (shell-run-files.ts).
 */
export type ShellFileUse =
  /** A shell or a source builtin that runs the file it names, whole. */
  | { readonly kind: "runs"; readonly word: string }
  /** A reader of the files it names: `cat` passes them whole, others a part. */
  | { readonly kind: "reads"; readonly words: readonly string[]; readonly isWhole: boolean }
  /** A shell that runs its input or a `-c` command line, which a reader may fill. */
  | { readonly kind: "runs-input" }
  | { readonly kind: "none" };

const SOURCE_BUILTINS: ReadonlySet<string> = new Set(["source", "."]);
/** The reader that passes a file's whole text, and those that pass a part of it. */
const WHOLE_READER = "cat";
const PART_READERS: ReadonlySet<string> = new Set([
  ...["sed", "head", "tail", "awk", "gawk", "cut", "grep", "egrep"],
]);
const OPTION_PREFIXES: readonly string[] = ["-", "+"];
const SHORT_OPTION_PREFIX = "-";
const LONG_OPTION_PREFIX = "--";
const END_OF_OPTIONS = "--";
/** The short options that make a shell run a command line or its input, not a file. */
const INPUT_OPTIONS_RE = /^-[A-Za-z]*[cs]/;
/** `-o pipefail` and `+o posix` name a shell option in the next word. */
const SET_OPTIONS: ReadonlySet<string> = new Set(["-o", "+o"]);
const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;
const PATH_SEPARATOR = "/";
const NONE: ShellFileUse = { kind: "none" };

const isOption = (word: string): boolean =>
  OPTION_PREFIXES.some((prefix) => word.startsWith(prefix));

const isInputOption = (word: string): boolean =>
  !word.startsWith(LONG_OPTION_PREFIX) &&
  word.startsWith(SHORT_OPTION_PREFIX) &&
  INPUT_OPTIONS_RE.test(word);

/** What a shell's words after its name run: the file of its first operand, or its input. */
function shellUse(words: readonly string[]): ShellFileUse {
  let index = 0;
  for (let word = words[index]; word !== undefined && isOption(word); word = words[index]) {
    if (word === END_OF_OPTIONS) {
      index += 1;
      break;
    }
    if (isInputOption(word)) {
      return { kind: "runs-input" };
    }
    index += SET_OPTIONS.has(word) ? 2 : 1;
  }
  const operand = words[index];
  return operand === undefined ? { kind: "runs-input" } : { kind: "runs", word: operand };
}

/** How a command's words hand a file to a shell (above). */
export function shellFileUse(values: readonly string[]): ShellFileUse {
  const start = values.findIndex((value) => !ASSIGNMENT_RE.test(value));
  if (start === -1) {
    return NONE;
  }
  const program = (values[start] as string).split(PATH_SEPARATOR).at(-1) ?? "";
  const words = values.slice(start + 1);
  if (SOURCE_BUILTINS.has(program)) {
    return words[0] === undefined ? NONE : { kind: "runs", word: words[0] };
  }
  if (SHELLS.has(program)) {
    return shellUse(words);
  }
  const isWhole = program === WHOLE_READER;
  if (!isWhole && !PART_READERS.has(program)) {
    return NONE;
  }
  return { kind: "reads", words: words.filter((word) => !isOption(word)), isWhole };
}
