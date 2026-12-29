import { commandRoles } from "../command-roles.js";
import { INPUT_REDIRECT } from "../shell-lexer/shell-syntax.js";
import type { Redirect } from "../shell-parser/shell-ast.js";
import { SHELLS, shellOptionWidth } from "../shell-scripts.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { ConsumerKind } from "./data-sinks.js";
import { findActionGlobs } from "./find-run-files.js";
import { scriptFolderPath } from "./script-folder-paths.js";

/**
 * Where the output of a command goes, read from the AST (ADR-048, the second-shell fallback):
 * a program that may run it, a known shell (the precise layer), nowhere that runs (a program
 * that drops it, the terminal, `/dev/null`), the output of the script, or a place named by a
 * key that a later command may run: a file (`> gen.sh`, then `sh gen.sh`), the output of a
 * function (`gen() { echo …; }`, then `gen | sh`), a variable (`a=(…)`, then `eval "${a[*]}"`).
 */
export type Destination =
  | { readonly kind: "run" }
  | { readonly kind: "shell" }
  | { readonly kind: "none" }
  | { readonly kind: "output" }
  | { readonly kind: "key"; readonly key: string };

export const RUN: Destination = { kind: "run" };
export const NONE: Destination = { kind: "none" };
export const OUTPUT: Destination = { kind: "output" };

/** The key of a file, by its name as written, without quotes and a leading `./`. */
export const fileKey = (name: string): string =>
  `${FILE_PREFIX}${name.replace(QUOTES_RE, "").replace(HERE_RE, "")}`;
const FILE_PREFIX = "file:";
/** Whether a key is a file's, which another shell of the same file system can run. */
export const isFileKey = (key: string): boolean => key.startsWith(FILE_PREFIX);
/** The path of a file's key. */
export const filePathOf = (key: string): string => key.slice(FILE_PREFIX.length);
/** The key of the output of a function. */
export const functionKey = (name: string): string => `function:${name}`;
/** The key of what a function writes to its error, which a caller may send to a program. */
export const functionErrorKey = (name: string): string => `function-error:${name}`;
/** The key of a variable's value. */
export const variableKey = (name: string): string => `variable:${name}`;

const QUOTES_RE = /["']/g;
/**
 * Folders whose files a program reads on its own: `.git/…` (hooks run on `git commit`, and
 * `.git/config` sets pagers, diff drivers, aliases), `.husky/…` (the hooks folder that husky
 * sets as `core.hooksPath`) and `.ssh/…` (`ProxyCommand` and `LocalCommand` in its config).
 */
const IMPLICIT_FOLDERS: ReadonlySet<string> = new Set([".git", ".husky", ".ssh"]);
/**
 * Files that a program reads on its own, as config, hooks or recipes, without the script naming
 * them to it: a text written there may run though no command of the script runs the file. The
 * readers of the Source's own Makefile or package.json never see what the script writes there.
 * The list is open-ended by nature: any tool may read a file by a fixed name. Only these names
 * are run on their own; every other written file is followed by the rules for named runs.
 * - `.gitattributes`, `.gitconfig`: diff and merge drivers and filters that git runs.
 * - `.npmrc`: `script-shell` and `node-options`, which npm uses for every script.
 * - `.bashrc`, `.bash_profile`, `.bash_login`, `.profile`, `.zshrc`, `.zshenv`, `.zprofile`:
 *   what a login, an interactive or any zsh shell sources.
 * - `.envrc`: what direnv runs when the folder is entered.
 * - `Makefile`, `makefile`, `GNUmakefile`: the recipes that `make` runs with no `-f`.
 * - `package.json`: the scripts that `npm run`, `npm test` and install hooks run.
 * - `justfile`, `Justfile`, `.justfile`, `Taskfile.yml`, `Taskfile.yaml`: what `just` and
 *   `task` run with no file named.
 * - `Dockerfile`, `Containerfile`: the `RUN` lines of `docker build .` and `podman build .`.
 * - `docker-compose.yml`, `docker-compose.yaml`, `compose.yml`, `compose.yaml`: the commands
 *   and builds of `docker compose up`.
 * - `Procfile`: the processes that foreman, honcho and platforms start.
 * - `.pre-commit-config.yaml`, `lefthook.yml`, `.lefthook.yml`: the hook entries that
 *   pre-commit and lefthook run on `git commit`.
 */
const IMPLICIT_FILES: ReadonlySet<string> = new Set([
  ".gitattributes",
  ".gitconfig",
  ".npmrc",
  ".bashrc",
  ".bash_profile",
  ".bash_login",
  ".profile",
  ".zshrc",
  ".zshenv",
  ".zprofile",
  ".envrc",
  "Makefile",
  "makefile",
  "GNUmakefile",
  "package.json",
  "justfile",
  "Justfile",
  ".justfile",
  "Taskfile.yml",
  "Taskfile.yaml",
  "Dockerfile",
  "Containerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  "compose.yml",
  "compose.yaml",
  "Procfile",
  ".pre-commit-config.yaml",
  "lefthook.yml",
  ".lefthook.yml",
]);

/** Whether a file key names a file that a program reads on its own, as config or hooks. */
export function isImplicitlyRead(key: string): boolean {
  const segments = key.slice(FILE_PREFIX.length).split(PATH_SEPARATOR);
  // A `.git` file names the folder git reads instead (`gitdir: …`), so it counts too.
  return (
    segments.some((segment) => IMPLICIT_FOLDERS.has(segment)) ||
    IMPLICIT_FILES.has(segments.at(-1) ?? "")
  );
}
const HERE_RE = /^(?:\.\/)+/;
/** Where the output of a command goes that a consumer of the kind `kind` reads. */
export function through(kind: ConsumerKind, after: Destination): Destination {
  switch (kind) {
    case "unknown":
      return RUN;
    case "shell":
      return { kind: "shell" };
    case "drop":
      return NONE;
    case "pass":
      return after;
    case "filter":
      // Past a filter, the text a shell reads is no longer the text written: data.
      return after.kind === "shell" ? RUN : after;
  }
}

const SOURCES: ReadonlySet<string> = new Set(["source", "."]);
const INPUT_FILES: ReadonlySet<string> = new Set(["/dev/stdin", "/dev/fd/0", "/proc/self/fd/0"]);
const OPTION_RE = /^[-+]/;
const COMMAND_OPTION_RE = /^-[A-Za-z]*c/;
/** A cluster of short options; one with `s` reads the script from the input (`bash -s < F`). */
const SHORT_CLUSTER_RE = /^-[A-Za-z]+$/;
const STDIN_OPTION = "s";
/** The word of `find -exec` that stands for each file found. */
const FOUND_FILE = "{}";
const END_OF_OPTIONS = "--";
const PATH_SEPARATOR = "/";
const XARGS = "xargs";
const FIND = "find";
const GIT = "git";
/** The programs whose own words name the files they run, below. */
const OTHER_RUNNERS: ReadonlySet<string> = new Set([FIND, GIT]);
/** The options of `find` that run the command after them on each file found. */
const FIND_RUNS: ReadonlySet<string> = new Set(["-exec", "-execdir", "-ok", "-okdir"]);
/**
 * Characters that make a word more than plain text: expansions, globs, braces, a tilde. An
 * escaped one is plain text, but it counts too, which runs more files, never fewer.
 */
const UNPLAIN_RE = /[$`*?[{~]/;
/** Whether a word as written is more than plain text, so the file it names is not known. */
export const isUnplainWord = (raw: string): boolean => UNPLAIN_RE.test(raw);
/** The key that stands for every file written: the file a run names may be any of them. */
export const EVERY_FILE = "file:*";

/** The index of the first word that is no option nor an option's argument; past the end if none. */
function firstOperand(after: ShellCommand): number {
  for (let index = 0; index < after.length; index++) {
    const value = after[index]?.value ?? "";
    if (value === END_OF_OPTIONS) {
      return index + 1;
    }
    if (!OPTION_RE.test(value)) {
      return index;
    }
    index += shellOptionWidth(value) - 1;
  }
  return after.length;
}

/** The last segment of a path. */
const baseName = (path: string): string => path.split(PATH_SEPARATOR).at(-1) ?? "";

/** Whether the program of a command is a shell or `source`. */
function isScriptRunner(words: ShellCommand, program: number): boolean {
  const name = baseName(words[program]?.value ?? "");
  return SOURCES.has(name) || SHELLS.has(name);
}

/** The key of the file that a shell reads its script from as input: `bash < gen.sh`. */
export function inputKey(source: string, redirects: readonly Redirect[]): string | undefined {
  const input = redirects.findLast((redirect) => redirect.operator === INPUT_REDIRECT);
  const text = input && source.slice(input.target.span.start, input.target.span.end);
  return text === undefined ? undefined : runKey(text, text);
}

/**
 * The key of a file that a command runs, by its word as written and its value: every file
 * for a word that is more than plain text (`g*.sh`, `"$f"`, `$(ls)`, `{}`, `~/g.sh`), whose file
 * the tool does not know.
 */
export function runKey(raw: string, value: string): string {
  if (!UNPLAIN_RE.test(raw)) {
    return fileKey(value);
  }
  const fromScript = scriptFolderPath(raw);
  return fromScript === undefined ? EVERY_FILE : fileKey(fromScript);
}

/**
 * The script file that a shell or `source` runs: its first word past the options and their
 * arguments, else its input (`bash < F`, `sh /dev/stdin < F`); none for `-c`, whose operand is
 * a command line.
 */
function scriptKey(words: ShellCommand, program: number, input: () => string | undefined) {
  const after = words.slice(program + 1);
  const operand = firstOperand(after);
  const options = after.slice(0, operand);
  if (options.some((word) => COMMAND_OPTION_RE.test(word.value))) {
    return undefined;
  }
  const isStdin = (value: string) => SHORT_CLUSTER_RE.test(value) && value.includes(STDIN_OPTION);
  if (options.some((word) => isStdin(word.value))) {
    return input();
  }
  const word = after[operand];
  return word === undefined || INPUT_FILES.has(word.value) ? input() : runKey(word.raw, word.value);
}

/** Whether a command runs a program by a path the tool does not know (`"$d"/gen`, `bin/*.sh`). */
export function runsUnknownPath(words: ShellCommand): boolean {
  const program = commandRoles(words).program;
  const word = program === undefined ? undefined : words[program];
  return (
    program !== undefined &&
    word?.value.includes(PATH_SEPARATOR) === true &&
    !isScriptRunner(words, program) &&
    !OTHER_RUNNERS.has(baseName(word.value)) &&
    runKey(word.raw, word.value) === EVERY_FILE
  );
}

/**
 * The keys of the files a command runs as a script: `sh F`, `bash -o pipefail F`, `. F`,
 * `source F`, `bash < F`, a program named by a path (`./gen.sh`, `run/gen.sh`, `"$d"/g.sh`), and
 * a script that `find -exec` runs. A shell that `xargs` starts runs the
 * files that its input names, which may be any.
 */
export function runFileKeys(
  words: ShellCommand,
  redirects: readonly Redirect[],
  source: string,
): string[] {
  const program = commandRoles(words).program;
  const word = program === undefined ? undefined : words[program];
  if (program === undefined || word === undefined) {
    return [];
  }
  if (isScriptRunner(words, program)) {
    const isFed = words.slice(0, program).some((before) => baseName(before.value) === XARGS);
    const input = isFed ? () => EVERY_FILE : () => inputKey(source, redirects);
    const key = scriptKey(words, program, input);
    return key === undefined ? [] : [key];
  }
  if (baseName(word.value) === FIND) {
    // Each command runs up to the next run option, so the words are read once in all.
    const runs = words.flatMap((run, index) => (FIND_RUNS.has(run.value) ? [index] : []));
    // Each run gets the files its own part of the expression lets through (find-predicates.ts).
    const globs = findActionGlobs(words.slice(program + 1), FIND_RUNS);
    return runs.flatMap((index, at) => {
      const known = globs[at];
      const found = known === undefined ? [EVERY_FILE] : known.map(fileKey);
      const run = words.slice(index + 1, runs[at + 1]);
      const keys = runFileKeys(run, [], source);
      const isEach = run.some((one) => one.value === FOUND_FILE);
      return isEach ? keys.flatMap((key) => (key === EVERY_FILE ? found : [key])) : keys;
    });
  }
  if (baseName(word.value) === GIT) {
    return hooksFolderKeys(words.slice(program + 1));
  }
  return word.value.includes(PATH_SEPARATOR) ? [runKey(word.raw, word.value)] : [];
}

/**
 * The files that git runs as hooks from a folder a command sets (`git config core.hooksPath D`,
 * `git -c core.hooksPath=D …`): every file under it, as a key that ends in `*`.
 */
function hooksFolderKeys(after: ShellCommand): string[] {
  return after.flatMap((word, index) => {
    const value = word.value.toLowerCase();
    const next = after[index + 1];
    if (value === HOOKS_PATH && next !== undefined) {
      return [folderKey(next.raw, next.value)];
    }
    const isSet = value.startsWith(`${HOOKS_PATH}=`);
    return isSet ? [folderKey(word.raw, word.value.slice(HOOKS_PATH.length + 1))] : [];
  });
}

/** The key of every file under a folder: every file written when the word is not plain. */
function folderKey(raw: string, value: string): string {
  if (UNPLAIN_RE.test(raw)) {
    return EVERY_FILE;
  }
  let folder = fileKey(value);
  while (folder.endsWith(PATH_SEPARATOR)) {
    folder = folder.slice(0, -1);
  }
  return `${folder}${PATH_SEPARATOR}*`;
}

/** The config key of git's hooks folder, which git reads in any case. */
const HOOKS_PATH = "core.hookspath";

/** The programs that write the files they name to their output, and copy none. */
const READERS: ReadonlySet<string> = new Set(["cat"]);

/**
 * A copy or move of one file to another: `cp F G`, `mv F G`, or another program with two
 * operands, which may copy; none with options or folders, and none for `cat`.
 */
export function fileCopy(words: ShellCommand): { from: string; to: string } | undefined {
  const program = commandRoles(words).program;
  // A program the tool does not know may copy (fail closed), but `cat a b` writes both files to
  // its output, which a pipe may run (round 23).
  const isCopy = program !== undefined && !READERS.has(baseName(words[program]?.value ?? ""));
  const operands = isCopy ? words.slice(program + 1) : [];
  const [from, to] = operands.map((word) => word.value);
  const isPlain = operands.length === 2 && operands.every((word) => !OPTION_RE.test(word.value));
  return isPlain && from !== undefined && to !== undefined ? { from, to } : undefined;
}
