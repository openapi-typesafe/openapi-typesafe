import { CONTAINER_FILE_OPTIONS } from "./container-run-calls.js";
import { MAKE_FILE_OPTIONS, MAKE_FOLDER_OPTIONS } from "./make-call-targets.js";
import { projectPathFrom } from "./relative-references.js";

/**
 * The programs besides a shell that run the text of a file they are given, whatever its name: by
 * an option (`make -f F`, `docker build -f F`), or line by line from their input (`xargs`,
 * `parallel`). The program is looked for among all words, since launchers may stand before it
 * (`sudo make -f F`); a word that only looks like one costs a step, never silence.
 */

/** What a command runs of the files it is given. */
export interface CodeFileUse {
  /** The files its options name as its commands, as written. */
  readonly words: readonly string[];
  /** The project folders its options move it to, which those files may be relative to. */
  readonly folders: readonly string[];
  /** Whether it runs commands from its input, or from a file of arguments. */
  readonly runsInput: boolean;
}

const MAKE = "make";
/** The variable that a recipe calls make by. */
const MAKE_VARIABLE_RE = /^\$[({]MAKE[)}]$/;
/** The options that name the file a program runs. */
const FILE_OPTIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ...[MAKE, "gmake"].map((name) => [name, MAKE_FILE_OPTIONS] as const),
  ...["docker", "podman", "buildah", "docker-compose", "podman-compose"].map(
    (name) => [name, CONTAINER_FILE_OPTIONS] as const,
  ),
  ["just", ["-f", "--justfile"]],
  ["task", ["-t", "--taskfile"]],
]);
const INPUT_RUNNERS: ReadonlySet<string> = new Set(["xargs", "parallel"]);
const LONG_OPTION_PREFIX = "--";
const LONG_VALUE = "=";
const PATH_SEPARATOR = "/";
const NO_USE: CodeFileUse = { words: [], folders: [], runsInput: false };

/** The program a word names, without its folders. */
const programOf = (word: string): string =>
  MAKE_VARIABLE_RE.test(word) ? MAKE : (word.split(PATH_SEPARATOR).at(-1) ?? "");

/** The values of the options `names` among words: `-f F`, `-fF`, `--file F`, `--file=F`. */
function optionValues(words: readonly string[], names: readonly string[]): string[] {
  return words.flatMap((word, index) => {
    if (names.includes(word)) {
      return words.slice(index + 1, index + 2);
    }
    return names.flatMap((name) => {
      const start = name.startsWith(LONG_OPTION_PREFIX) ? `${name}${LONG_VALUE}` : name;
      return word.startsWith(start) ? [word.slice(start.length)] : [];
    });
  });
}

/** What the command of these words runs of the files it is given (above). */
export function codeFileUse(values: readonly string[], folder = ""): CodeFileUse {
  const at = values.findIndex((value) => FILE_OPTIONS.has(programOf(value)));
  const names = FILE_OPTIONS.get(programOf(values[at] ?? "")) ?? [];
  const runsInput = values.some((value) => INPUT_RUNNERS.has(programOf(value)));
  if (names.length === 0) {
    return { ...NO_USE, runsInput };
  }
  const words = values.slice(at + 1);
  const folders = optionValues(words, MAKE_FOLDER_OPTIONS).flatMap(
    (moved) => projectPathFrom(folder, moved) ?? [],
  );
  return { words: optionValues(words, names), folders, runsInput };
}
