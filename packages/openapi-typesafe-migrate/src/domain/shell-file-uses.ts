import { commandRoles } from "./command-roles.js";
import { SHELLS, shellOptionWidth } from "./shell-scripts.js";

/**
 * How one command takes part in a shell running a part of a file (ADR-048, twenty-fourth
 * review): a reader passes some lines of a file on (`sh -c "$(sed -n 2p run.md)"`) to a shell
 * that runs its input or a command line. The caller pairs readers with such shells on one line
 * (shell-run-files.ts). The files run whole are found by the shell reader (text-run-files.ts).
 * The program is found after its launchers (`sudo sed …`), and a shell's options are read by
 * the one reader of shell options (shell-scripts.ts).
 */
export type ShellFileUse =
  /** A reader that passes a part of the files it names. */
  | { readonly kind: "reads-part"; readonly words: readonly string[] }
  /** A shell that runs its input or a `-c` command line, which a reader may fill. */
  | { readonly kind: "runs-input" }
  | { readonly kind: "none" };

/** The readers that pass a part of a file's text. */
const PART_READERS: ReadonlySet<string> = new Set([
  ...["sed", "head", "tail", "awk", "gawk", "cut", "grep", "egrep"],
]);
const OPTION_PREFIXES: readonly string[] = ["-", "+"];
const SHORT_OPTION_PREFIX = "-";
const LONG_OPTION_PREFIX = "--";
const END_OF_OPTIONS = "--";
/** The short options that make a shell run a command line or its input, not a file. */
const INPUT_OPTIONS_RE = /^-[A-Za-z]*[cs]/;
const PATH_SEPARATOR = "/";
const NONE: ShellFileUse = { kind: "none" };

const isOption = (word: string): boolean =>
  OPTION_PREFIXES.some((prefix) => word.startsWith(prefix));

const isInputOption = (word: string): boolean =>
  !word.startsWith(LONG_OPTION_PREFIX) &&
  word.startsWith(SHORT_OPTION_PREFIX) &&
  INPUT_OPTIONS_RE.test(word);

/** Whether a shell's words after its name run its input or a command line, not a file. */
function runsInput(words: readonly string[]): boolean {
  let index = 0;
  for (let word = words[index]; word !== undefined && isOption(word); word = words[index]) {
    if (word === END_OF_OPTIONS) {
      return words[index + 1] === undefined;
    }
    if (isInputOption(word)) {
      return true;
    }
    index += shellOptionWidth(word);
  }
  return words[index] === undefined;
}

/** The words as the role tables read them: values with no place. */
const placeless = (values: readonly string[]) =>
  values.map((value) => ({ start: 0, end: 0, value, raw: value }));

/** How a command's words take part in a shell running a part of a file (above). */
export function shellFileUse(values: readonly string[]): ShellFileUse {
  const program = commandRoles(placeless(values)).program;
  if (program === undefined) {
    return NONE;
  }
  const name = (values[program] as string).split(PATH_SEPARATOR).at(-1) ?? "";
  const words = values.slice(program + 1);
  if (SHELLS.has(name)) {
    return runsInput(words) ? { kind: "runs-input" } : NONE;
  }
  if (!PART_READERS.has(name)) {
    return NONE;
  }
  return { kind: "reads-part", words: words.filter((word) => !isOption(word)) };
}
