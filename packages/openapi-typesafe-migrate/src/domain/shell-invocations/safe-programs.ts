import type { ShellCommand } from "../shell-word-parts.js";
import { WRITERS } from "./producer-texts.js";

/**
 * Programs whose arguments are uses that run nothing (ADR-048, the second-shell fallback). A
 * program is on the list only when no argument, option or subcommand of it can run a command:
 * none has an exec, a hook, a pager, an editor, an alias or a filter that an argument names.
 * Each entry says why. Programs that can are left off on purpose: `gh` (`gh alias set --shell`,
 * extensions), `mail` and `mailx` (`-S sendmail=…`, `~!` escapes), `sendmail` (mailers that a
 * config names), `find` (`-exec`), `xargs`, and `git` but for the subcommands below.
 */
const SAFE_PROGRAMS: ReadonlySet<string> = new Set([
  // Remove, list, create, or change the mode of files: no option runs anything.
  "rm",
  "ls",
  "touch",
  "chmod",
  "mkdir",
  // Copy text to the output or to files, or count it: no option runs anything. `tee`'s files
  // are destinations of the writer before it, decided where the data goes.
  "cat",
  "tee",
  "wc",
  // Send text to the clipboard or the system log: no option runs anything.
  "pbcopy",
  "xclip",
  "xsel",
  "wl-copy",
  "clip",
  "clip.exe",
  "logger",
  // Sends text over the network; its config file (`-K`) holds options, none of which runs.
  "curl",
  // Formats files; a plugin is a module it loads by name, never text it gives to a shell.
  "prettier",
  // Search text for a pattern: no option runs anything (GNU and BSD grep; not `rg --pre`).
  "grep",
  "egrep",
  "fgrep",
  // Do nothing with their arguments.
  "true",
  ":",
]);

/**
 * `test` and `[` compare their arguments, but `-v` reads an array subscript, which bash expands
 * as arithmetic that may hold a command substitution.
 */
const TESTS: ReadonlySet<string> = new Set(["test", "["]);
const TEST_VARIABLE = "-v";
const GIT = "git";
/**
 * Subcommands of git that run no argument: hooks, the pager and the editor come from the
 * repository's config, which a script writes only with `git config` or `-c`, both left off.
 * Any word between `git` and the subcommand (`-c`, `-C`, `--exec-path`) is not proven safe.
 */
const GIT_SAFE_SUBCOMMANDS: ReadonlySet<string> = new Set([
  "add",
  "commit",
  "diff",
  "status",
  "log",
]);

/** Whether the program at `program` runs none of its arguments. */
export function isSafeProgram(words: ShellCommand, program: number): boolean {
  const name = words[program]?.value ?? "";
  const after = words.slice(program + 1);
  if (TESTS.has(name)) {
    return after.every((word) => word.value !== TEST_VARIABLE);
  }
  if (name === GIT) {
    return GIT_SAFE_SUBCOMMANDS.has(after[0]?.value ?? "");
  }
  return SAFE_PROGRAMS.has(name);
}

/**
 * Whether the arguments of the program at `program` are text, not command places (round 21):
 * it runs none of them, or it writes them (`echo`, `printf`). Where a writer's text goes to a
 * shell, the data model of ADR-048 reads it there.
 */
export const takesTextArguments = (words: ShellCommand, program: number): boolean =>
  isSafeProgram(words, program) || WRITERS.has(words[program]?.value ?? "");

/** The folder of installed packages: a path into it names a file the migration removes. */
const PACKAGE_FOLDER = "node_modules/";

/**
 * Whether an argument of such a program is only text: not a path into the installed packages
 * (`cat node_modules/openapi-fetch/README.md`), which breaks once the old package is gone.
 */
export const isTextArgument = (value: string): boolean => !value.includes(PACKAGE_FOLDER);
