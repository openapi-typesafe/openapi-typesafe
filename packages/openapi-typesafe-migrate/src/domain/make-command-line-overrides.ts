import { appendAll } from "./list-append.js";
import { makefilesRead } from "./make-call-targets.js";
import { GENERATOR_COMMAND } from "./package-names.js";
import type { ScriptCallIndex } from "./package-script-sites.js";
import { passedOnCalls } from "./passed-on-calls.js";
import type { ProjectCommand } from "./project-commands.js";

/**
 * The variables that a `make` call outside the Makefiles sets on its command line (ADR-048,
 * seventeenth to nineteenth reviews): `make gen V0='npx other'` in a CI step, a package.json
 * script, a justfile recipe, a Dockerfile `RUN`, a Compose command or a shell script, each read
 * by the shared command reader (project-commands.ts), continued lines and quoted list items too.
 * A call of a package.json script passes its words on to the script's last command (`npm run gen
 * -- V0=x` with `"gen": "make gen"`; passed-on-calls.ts), so those words are read as that make
 * call's too. A command-line value replaces every plain assignment of the name in the Makefile
 * make reads, so the name has that value as well as the file's own: a use whose program goes
 * through it gets a step, no rename. A call that may set names the tool does not see (an
 * expansion after make, `$ARGS`; `MAKEFLAGS` in its file or a file it sources; `make -e`, which
 * lets the environment win; make words from `xargs`) may set any name. The names count for the
 * Makefiles the call reads (make-call-targets.ts): `make -C web gen V0=x` sets `V0` of
 * web/Makefile only. Each such call is a place a step names (`OutsideMakeCall`).
 */

/** The names the outside make calls set, or that they may set any name. */
export interface CommandLineNames {
  readonly names: ReadonlySet<string>;
  readonly isAny: boolean;
}

export const NO_COMMAND_LINE_NAMES: CommandLineNames = { names: new Set(), isAny: false };

/** A make call outside the Makefiles that sets names on its command line, and where it is. */
export interface OutsideMakeCall extends CommandLineNames {
  /** `path:line` of the command that writes the names. */
  readonly location: string;
  /** The Makefiles it reads; undefined where it may read any. */
  readonly makefiles: readonly string[] | undefined;
  /**
   * The names it sets to a value that names the old generator (`make gen N=openapi-typescript`):
   * a recipe that runs one runs the old generator (round 25).
   */
  readonly generatorNames?: ReadonlySet<string>;
}

/** The names that words set to a value naming the old generator (above). */
function generatorWordNames(words: readonly string[]): Set<string> {
  const names = new Set<string>();
  for (const word of words) {
    const name = ASSIGNMENT_RE.exec(word)?.[1];
    if (name !== undefined && word.includes(GENERATOR_COMMAND)) {
      names.add(name);
    }
  }
  return names;
}

/** The names that outside make calls set in each Makefile, and the calls that set them. */
export interface CommandLineOverrides {
  readonly namesOf: (makefile: string) => CommandLineNames;
  readonly callsOf: (makefile: string) => readonly OutsideMakeCall[];
}

export const NO_COMMAND_LINE_OVERRIDES: CommandLineOverrides = {
  namesOf: () => NO_COMMAND_LINE_NAMES,
  callsOf: () => [],
};

/** The names of the programs that run make. */
const MAKE_PROGRAMS: ReadonlySet<string> = new Set(["make", "gmake"]);
/** Programs that give the command they run words from their input. */
const INPUT_RUNNERS: ReadonlySet<string> = new Set(["xargs", "parallel"]);
/** Assignments of the variables make reads its options and command-line values from. */
const MAKE_FLAGS_RE = /^(?:GNU)?MAKEFLAGS=|^MFLAGS=/;
/** make's options that take the next word as their value (`-f ci.mk`, `-C web`). */
const VALUE_OPTIONS: ReadonlySet<string> = new Set([
  ...["-f", "-C", "-I", "-o", "-W", "--file", "--makefile", "--directory"],
  ...["--include-dir", "--old-file", "--assume-old", "--what-if", "--new-file", "--assume-new"],
]);
/** Short options of make that take a value, which the rest of their word is (`-Cweb`). */
const VALUE_LETTERS: ReadonlySet<string> = new Set(["C", "f", "I", "o", "W", "j", "l"]);
const ENVIRONMENT_OPTION = "e";
const ENVIRONMENT_LONG_OPTION = "--environment-overrides";
/** An assignment of MAKEFLAGS in a Makefile, with its value. */
const MAKEFILE_FLAGS_RE =
  /^[ \t]*(?:(?:override|export)[ \t]+)*(?:GNU)?MAKEFLAGS[ \t]*(?:\+|\?|:{1,3})?=(.*)$/gm;
/** A word of MAKEFLAGS that is one cluster of option letters without its dash (`ek`). */
const BARE_LETTERS_RE = /^[A-Za-z]+$/;
/**
 * A command-line assignment of make (`V=x`, `V:=x`, `V+=x`), with blanks around the name too:
 * make reads one quoted word `'V0 = other'` as an assignment (ADR-048, twentieth review).
 */
const ASSIGNMENT_RE = /^\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*(?::::=|::=|:=|\?=|!=|\+?=)/;
/** Text that expands to words the tool does not see. */
const EXPANSION_RE = /[$`]/;
const OPTION_PREFIX = "-";
const LONG_PREFIX = "--";
const END_OF_OPTIONS = "--";
const PATH_SEPARATOR = "/";
const BLANKS_RE = /\s+/;

const baseName = (value: string): string => value.split(PATH_SEPARATOR).at(-1) ?? "";

/** Whether a cluster of short option letters holds `e` before a letter that takes a value. */
function holdsEnvironmentLetter(letters: string): boolean {
  for (const letter of letters) {
    if (letter === ENVIRONMENT_OPTION) {
      return true;
    }
    if (VALUE_LETTERS.has(letter)) {
      return false;
    }
  }
  return false;
}

/** `-e` alone or among other short options, and its long form: the environment wins. */
const isEnvironmentOption = (word: string): boolean =>
  word === ENVIRONMENT_LONG_OPTION ||
  (word.startsWith(OPTION_PREFIX) &&
    !word.startsWith(LONG_PREFIX) &&
    holdsEnvironmentLetter(word.slice(1)));

/**
 * Whether a Makefile turns `-e` on for its own run (`MAKEFLAGS += -e`; ADR-048, nineteenth
 * review): the environment then wins over every assignment of the file, so any name may have a
 * value the file does not write.
 */
export function setsEnvironmentOverrides(text: string): boolean {
  for (const match of text.matchAll(MAKEFILE_FLAGS_RE)) {
    const words = (match[1] ?? "").trim().split(BLANKS_RE);
    const [first] = words;
    const isBare = first !== undefined && BARE_LETTERS_RE.test(first);
    if (words.some(isEnvironmentOption) || (isBare && holdsEnvironmentLetter(first))) {
      return true;
    }
  }
  return false;
}

/** The names one make call's words after make set; undefined where they may set any. */
function wordNames(words: readonly string[]): string[] | undefined {
  const names: string[] = [];
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] as string;
    if (word === END_OF_OPTIONS) {
      continue;
    }
    if (word.startsWith(OPTION_PREFIX)) {
      if (isEnvironmentOption(word)) {
        return undefined;
      }
      at += VALUE_OPTIONS.has(word) ? 1 : 0;
      continue;
    }
    if (EXPANSION_RE.test(word)) {
      return undefined;
    }
    const name = ASSIGNMENT_RE.exec(word)?.[1];
    appendAll(names, name === undefined ? [] : [name]);
  }
  return names;
}

/** The index of the make program among a command's words, or -1. */
const makeIndex = (values: readonly string[]): number =>
  values.findIndex((value) => MAKE_PROGRAMS.has(baseName(value)));

/** The names a command's make call sets (above), from the index of make in its words. */
function makeNames(values: readonly string[], at: number, setsMakeFlags: boolean) {
  const before = values.slice(0, at);
  const isFed = before.some((value) => INPUT_RUNNERS.has(baseName(value)));
  const isFlagged = setsMakeFlags || before.some((value) => MAKE_FLAGS_RE.test(value));
  const names = wordNames(values.slice(at + 1));
  const isAny = isFed || isFlagged || names === undefined;
  return { names: new Set(names ?? []), isAny };
}

/** What the outside commands of the project read to find their make calls. */
export interface OutsideCommands {
  readonly commands: readonly ProjectCommand[];
  readonly calls: ScriptCallIndex;
  /** Whether a file is a Makefile, whose own sub-make calls are read with it (make-calls.ts). */
  readonly isMakefile: (path: string) => boolean;
  /** Whether a file, or a file it sources, sets `MAKEFLAGS` for the make calls it runs. */
  readonly setsMakeFlags: (path: string) => boolean;
  /** The project's Makefiles, which a call reads by its folder (make-call-targets.ts). */
  readonly makefiles: ReadonlySet<string>;
  /** The folders a command may start in; undefined where it may start in any. */
  readonly startsOf: (command: ProjectCommand) => readonly string[] | undefined;
}

/**
 * The package.json scripts whose make call gets command-line names from the words their callers
 * pass (`npm run gen -- V0=x` with `"gen": "make gen"`), by `manifest:script`. Run alone, such
 * a script gives make the file's values, so the value differs by the run (ADR-048, eighteenth
 * review): each gets a step at its own line, as `make gen` run alone gets one in the Makefile.
 */
export function namePassingScripts(outside: Pick<OutsideCommands, "commands" | "calls">) {
  const passing = passedOnCalls(outside.commands, outside.calls).filter(({ values, passed }) => {
    const names = wordNames(passed);
    return makeIndex(values) >= 0 && (names === undefined || names.length > 0);
  });
  return new Set(passing.map(({ end }) => `${end.path}:${end.script ?? ""}`));
}

/** The outside make call of a command with these words, or undefined where it sets no name. */
function outsideCall(
  command: ProjectCommand,
  values: readonly string[],
  location: string,
  outside: OutsideCommands,
): OutsideMakeCall | undefined {
  const at = makeIndex(values);
  if (at < 0) {
    return undefined;
  }
  const { names, isAny } = makeNames(values, at, outside.setsMakeFlags(command.path));
  if (names.size === 0 && !isAny) {
    return undefined;
  }
  const starts = outside.startsOf(command);
  const makefiles = makefilesRead(values.slice(at + 1), starts, outside.makefiles);
  const generatorNames = generatorWordNames(values.slice(at + 1));
  return { location, names, isAny, makefiles, generatorNames };
}

/** The outside make calls that set names (above): the commands and the words passed on. */
function outsideCalls(outside: OutsideCommands): OutsideMakeCall[] {
  const placeOf = ({ path, line }: ProjectCommand): string => `${path}:${line}`;
  const direct = outside.commands
    .filter(({ path }) => !outside.isMakefile(path))
    .map((command) => outsideCall(command, command.values, placeOf(command), outside));
  const passed = passedOnCalls(outside.commands, outside.calls).map(({ end, values, site }) =>
    outsideCall(end, values, placeOf(site.command), outside),
  );
  return [...direct, ...passed].filter((call): call is OutsideMakeCall => call !== undefined);
}

/** The names that the make calls outside the Makefiles set, by the Makefile they read. */
export function commandLineOverrides(outside: OutsideCommands): CommandLineOverrides {
  const anywhere: OutsideMakeCall[] = [];
  const byMakefile = new Map<string, OutsideMakeCall[]>();
  for (const call of outsideCalls(outside)) {
    for (const makefile of call.makefiles ?? []) {
      const known = byMakefile.get(makefile) ?? [];
      byMakefile.set(makefile, known);
      known.push(call);
    }
    if (call.makefiles === undefined) {
      anywhere.push(call);
    }
  }
  const callsOf = (makefile: string) => [...anywhere, ...(byMakefile.get(makefile) ?? [])];
  return {
    callsOf,
    namesOf: (makefile) => {
      const calls = callsOf(makefile);
      return {
        names: new Set(calls.flatMap(({ names }) => [...names])),
        isAny: calls.some(({ isAny }) => isAny),
      };
    },
  };
}
