import { INSTALLERS, LAUNCHERS, type Launcher } from "./command-launchers.js";
import { appendAll } from "./list-append.js";
import { ASSIGNMENT_RE } from "./shell-assignments.js";
import type { ShellCommand, ShellWord } from "./shell-word-parts.js";

/**
 * What the words of one shell command are: which word is the program it runs, after launchers
 * such as `npx`, `pnpm exec`, `cross-env` or `node`, and which words name packages to install.
 * The other words are arguments of whichever program owns them, and are never renamed for it.
 */

/** A word that names a package, and the package part of it (`--package=x` names `x`). */
export interface PackageWord {
  readonly word: ShellWord;
  readonly value: string;
  /** Whether a removal names it (`npm uninstall x`), which keeps an old name (round 21). */
  readonly isRemoved?: boolean;
}

export interface CommandRoles {
  /** The index of the program's word, or undefined for an install or an empty command. */
  readonly program: number | undefined;
  readonly packages: readonly PackageWord[];
}

const END_OF_OPTIONS = "--";

const isOption = (word: ShellWord): boolean => word.value.startsWith("-") && word.value.length > 1;

/** The first word after the `NAME=value` assignments that may start a command. */
function skipAssignments(words: ShellCommand, start: number): number {
  let index = start;
  while (index < words.length && ASSIGNMENT_RE.test((words[index] as ShellWord).raw)) {
    index++;
  }
  return index;
}

/**
 * The Windows file suffixes of a program that npm, pnpm and yarn install (`npx.cmd`), for the
 * launchers and for the bins of packages (`openapi-typescript.cmd`) alike.
 */
const WINDOWS_PROGRAM_SUFFIX_RE = /\.(?:cmd|exe|ps1)$/i;

/** The Windows suffix of a program word (`.cmd` of `npx.cmd`), or "" for none. */
export const windowsSuffix = (value: string): string =>
  WINDOWS_PROGRAM_SUFFIX_RE.exec(value)?.[0] ?? "";

/** The program a word names without its Windows suffix: `npx` of `npx.cmd`. */
export const withoutWindowsSuffix = (value: string): string =>
  value.slice(0, value.length - windowsSuffix(value).length);

/** The folders of a path before the program it names: `/usr/bin/` of `/usr/bin/env`. */
const FOLDERS_RE = /^.*[/\\]/;

/**
 * The name of a word of a launcher or installer: `npx` of `npx.cmd`, `tini` of `/sbin/tini`. A
 * container image runs its init program by its path, and a shell finds `/usr/bin/env` as `env`.
 */
const entryWord = (word: ShellWord | undefined): string | undefined =>
  word === undefined ? undefined : withoutWindowsSuffix(word.value.replace(FOLDERS_RE, ""));

/** The entry name of the word at an index of a command. */
type EntryNameAt = (at: number) => string | undefined;

/**
 * The entry names of a command's words, each read once on first use: every launcher and
 * installer entry is matched against the same words, which a Makefile reads for each command.
 */
function entryNames(words: ShellCommand): EntryNameAt {
  const names = new Map<number, string | undefined>();
  return (at) => {
    if (!names.has(at)) {
      names.set(at, entryWord(words[at]));
    }
    return names.get(at);
  };
}

/** A launcher or installer: the words that start it. */
interface Entry {
  readonly words: readonly string[];
}

/**
 * The entries by their first word, each group in the order of the list, so `pnpm dlx` still
 * comes before `pnpm`. A command is matched against the few entries its word can start.
 */
function byFirstWord<T extends Entry>(entries: readonly T[]): ReadonlyMap<string, readonly T[]> {
  const groups = new Map<string, T[]>();
  for (const entry of entries) {
    const first = entry.words[0] ?? "";
    groups.set(first, [...(groups.get(first) ?? []), entry]);
  }
  return groups;
}

const NO_OPTIONS: ReadonlySet<string> = new Set();
const INSTALLERS_BY_FIRST_WORD = byFirstWord(INSTALLERS);
const LAUNCHERS_BY_FIRST_WORD = byFirstWord(LAUNCHERS);

/** The first entry whose words start the command at `index`. */
function matchingPrefix<T extends Entry>(
  entries: ReadonlyMap<string, readonly T[]>,
  nameAt: EntryNameAt,
  index: number,
): T | undefined {
  return entries
    .get(nameAt(index) ?? "")
    ?.find((entry) => entry.words.every((name, offset) => nameAt(index + offset) === name));
}

/** The index after the options of `names`, each with its value, that stand at `from`. */
function skipValued(words: ShellCommand, from: number, names: ReadonlySet<string>): number {
  let at = from;
  for (let word = words[at]; word !== undefined; word = words[at]) {
    const [name = "", inline] = word.value.split("=", 2);
    if (!names.has(name)) {
      break;
    }
    at += inline === undefined ? 2 : 1;
  }
  return at;
}

/** The first launcher that starts at `index`, and the index after the words that start it. */
function launcherAt(words: ShellCommand, nameAt: EntryNameAt, index: number) {
  const group = LAUNCHERS_BY_FIRST_WORD.get(nameAt(index) ?? "") ?? [];
  for (const launcher of group) {
    const [, ...rest] = launcher.words;
    const next = skipValued(words, index + 1, launcher.optionsBefore ?? NO_OPTIONS);
    if (rest.every((name, offset) => nameAt(next + offset) === name)) {
      return { launcher, start: next + rest.length };
    }
  }
  return undefined;
}

/** An option with its value in the same word (`--package=x`): the package it names, if any. */
function inlineOptionPackage(word: ShellWord, launcher: Launcher): PackageWord | undefined {
  const equals = word.value.indexOf("=");
  const name = word.value.slice(0, equals);
  return launcher.packageOptions.has(name)
    ? { word, value: word.value.slice(equals + 1) }
    : undefined;
}

/**
 * The index of the program a launcher runs: the first word after its options. Options that take
 * a value skip it, and the values of package options are collected into `packages`.
 */
function launchedProgram(
  words: ShellCommand,
  start: number,
  launcher: Launcher,
  packages: PackageWord[],
): number {
  let index = start;
  while (index < words.length && isOption(words[index] as ShellWord)) {
    const option = words[index++] as ShellWord;
    if (option.value === END_OF_OPTIONS) {
      break;
    }
    const inline = option.value.includes("=") ? inlineOptionPackage(option, launcher) : undefined;
    if (inline !== undefined) {
      packages.push(inline);
    }
    const value = words[index];
    if (!option.value.includes("=") && launcher.valueOptions.has(option.value) && value) {
      if (launcher.packageOptions.has(option.value)) {
        packages.push({ word: value, value: value.value });
      }
      index++;
    }
  }
  return index;
}

/** The package arguments of an install command: every word that is not an option. */
const installArguments = (words: ShellCommand, start: number, isRemoved: boolean): PackageWord[] =>
  words
    .slice(start)
    .filter((word) => !isOption(word))
    .map((word) => ({ word, value: word.value, isRemoved }));

/**
 * Where the data words of a question to the registry start (`npm view openapi-typescript
 * version`, twenty-fourth review): they name a package of the registry, which is no command
 * place; undefined for any other command.
 */
export function registryQueryData(words: ShellCommand): number | undefined {
  const nameAt = entryNames(words);
  const index = skipAssignments(words, 0);
  const installer = matchingPrefix(INSTALLERS_BY_FIRST_WORD, nameAt, index);
  return installer?.isRegistryQuery === true ? index + installer.words.length : undefined;
}

/** The roles of the words of one simple command. */
export function commandRoles(words: ShellCommand): CommandRoles {
  const packages: PackageWord[] = [];
  const nameAt = entryNames(words);
  let index = skipAssignments(words, 0);
  while (index < words.length) {
    const installer = matchingPrefix(INSTALLERS_BY_FIRST_WORD, nameAt, index);
    if (installer !== undefined) {
      const start = index + installer.words.length;
      const isData = installer.isRegistryQuery === true;
      appendAll(packages, isData ? [] : installArguments(words, start, installer.isRemoval));
      return { program: undefined, packages };
    }
    const found = launcherAt(words, nameAt, index);
    if (found === undefined) {
      return { program: index, packages };
    }
    const { launcher, start } = found;
    const afterOptions = launchedProgram(words, start, launcher, packages);
    index = skipAssignments(words, afterOptions + launcher.operands);
  }
  return { program: undefined, packages };
}
