import { commandRoles, withoutWindowsSuffix } from "./command-roles.js";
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
  ...["sh", "bash", "dash", "ash", "zsh", "ksh"],
  ...["pwsh", "powershell", "cmd"],
  ...["msys2", "wsl-bash"],
]);
const FOLDERS_RE = /^.*[/\\]/;
const BLANKS_RE = /\s+/;

/** The words of a program written as one command line (`bash -e {0}`, a shebang's line). */
export const commandLineWords = (line: string): string[] =>
  line
    .trim()
    .split(BLANKS_RE)
    .filter((word) => word !== "");

const asWord = (value: string): ShellWord => ({ start: 0, end: 0, value, raw: value });

/** The name of the program that the words run, past the launchers before it. */
export function programName(words: readonly string[]): string {
  const { program = 0 } = commandRoles(words.map(asWord));
  return withoutWindowsSuffix((words[program] ?? "").replace(FOLDERS_RE, ""));
}

/** Whether the words run a shell whose scripts the tool reads as commands. */
export const isCommandLineShell = (words: readonly string[]): boolean =>
  COMMAND_LINE_SHELLS.has(programName(words));
