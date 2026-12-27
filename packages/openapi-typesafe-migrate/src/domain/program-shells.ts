import { commandRoles, withoutWindowsSuffix } from "./command-roles.js";
import { envSplitWords, withEnvSplitStrings } from "./env-split-strings.js";
import { SHELLS, WINDOWS_SHELLS } from "./shell-scripts.js";
import type { ShellWord } from "./shell-word-parts.js";

/**
 * Whether the program that a front-end names for a script is a shell whose scripts the tool
 * reads as commands (a Docker `SHELL`, a CI `shell`, a just `set shell` or `[script(…)]`, a
 * shebang). Every front-end gives all the words it has, and the launchers that the shell policy
 * knows (`/usr/bin/env bash -c`, `busybox sh -c`, `nix develop -c bash -c`) are seen through
 * to the program they start. The name is the last segment of a path, with either slash and with
 * blanks in it (`C:/Program Files/Git/bin/bash.exe`), without a Windows suffix.
 */

/**
 * Shells whose scripts are command lines as the tool reads them: POSIX shells, PowerShell, cmd,
 * and the wrappers that run bash on Windows (`msys2 {0}` of setup-msys2, `wsl-bash {0}` of
 * setup-wsl). Fish and Nushell have a grammar of their own, which the shell parser does not
 * read, so their scripts are code of another language.
 */
const COMMAND_LINE_SHELLS: ReadonlySet<string> = new Set([
  ...SHELLS,
  ...WINDOWS_SHELLS,
  ...["msys2", "wsl-bash"],
]);
const FOLDERS_RE = /^.*[/\\]/;
const BLANKS_RE = /\s+/;

const SPLIT_OPTION = "-S";
const LONG_SPLIT_OPTION = "--split-string";
const ENV_PROGRAM = "env";

/** The `-S` string that starts `rest`, the words after `env`; else undefined. */
function envSplitString(rest: string): string | undefined {
  const option = [LONG_SPLIT_OPTION, SPLIT_OPTION].find((each) => rest.startsWith(each));
  if (option === undefined) {
    return undefined;
  }
  const after = rest.slice(option.length);
  const isLong = option === LONG_SPLIT_OPTION;
  // `--split-string=x` or `--split-string x`; `-Sx` or `-S x`. A longer option is no -S.
  if (isLong && !(after.startsWith("=") || BLANKS_RE.test(after.charAt(0)))) {
    return undefined;
  }
  return (isLong && after.startsWith("=") ? after.slice(1) : after).trimStart();
}

/**
 * The words of a program written as one command line (`bash -e {0}`, a shebang's line). After
 * `env -S` the rest of the line is the string that env splits by its own rules, quotes
 * included: Linux gives a shebang's whole rest as one argument (`#!/usr/bin/env -S "bash" -e`).
 */
export function commandLineWords(line: string): string[] {
  const words = line
    .trim()
    .split(BLANKS_RE)
    .filter((word) => word !== "");
  const [first] = words;
  if (first === undefined || first.replace(FOLDERS_RE, "") !== ENV_PROGRAM) {
    return words;
  }
  const split = envSplitString(line.trim().slice(first.length).trimStart());
  return split === undefined ? words : [first, ...envSplitWords(split)];
}

const asWord = (value: string): ShellWord => ({ start: 0, end: 0, value, raw: value });

/** The name of the program that the words run, past the launchers before it. */
export function programName(words: readonly string[]): string {
  const split = withEnvSplitStrings(words);
  const { program = 0 } = commandRoles(split.map(asWord));
  return withoutWindowsSuffix((split[program] ?? "").replace(FOLDERS_RE, ""));
}

/** Whether the words run a shell whose scripts the tool reads as commands. */
export const isCommandLineShell = (words: readonly string[]): boolean =>
  COMMAND_LINE_SHELLS.has(programName(words));
