import type { ScriptCallIndex, ScriptCallSite } from "./package-script-sites.js";
import type { ProjectCommand } from "./project-commands.js";

/**
 * The variables that a `make` call outside the Makefiles sets on its command line (ADR-048,
 * seventeenth and eighteenth reviews): `make gen V0='npx other'` in a CI step, a package.json
 * script, a justfile recipe, a Dockerfile `RUN`, a Compose command or a shell script, each read
 * by the shared command reader (project-commands.ts), continued lines and quoted list items too.
 * A call of a package.json script passes its words on to the script's last command (`npm run gen
 * -- V0=x` with `"gen": "make gen"`), so those words are read as that make call's too. A
 * command-line value replaces every plain assignment of the name in the Makefile make reads, so
 * the name has that value as well as the file's own: a use whose program goes through it gets a
 * step, no rename. A call that may set names the tool does not see (an expansion after make,
 * `$ARGS`; `MAKEFLAGS` in the file; `make -e`, which lets the environment win; make words from
 * `xargs`) may set any name. Which Makefile a call reads depends on where it runs, so the names
 * count for each one.
 */

/** The names the outside make calls set, or that they may set any name. */
export interface CommandLineNames {
  readonly names: ReadonlySet<string>;
  readonly isAny: boolean;
}

export const NO_COMMAND_LINE_NAMES: CommandLineNames = { names: new Set(), isAny: false };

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
/** Short options of make, alone or together (`-e`, `-ek`). */
const SHORT_OPTIONS_RE = /^-[A-Za-z]+$/;
const ENVIRONMENT_OPTION = "e";
const ENVIRONMENT_LONG_OPTION = "--environment-overrides";

/** `-e` alone or among other short options, and its long form: the environment wins. */
const isEnvironmentOption = (word: string): boolean =>
  word === ENVIRONMENT_LONG_OPTION ||
  (SHORT_OPTIONS_RE.test(word) && word.includes(ENVIRONMENT_OPTION));
/** A command-line assignment of make (`V=x`, `V:=x`, `V+=x`). */
const ASSIGNMENT_RE = /^([A-Za-z_][A-Za-z0-9_.-]*)(?::::=|::=|:=|\?=|!=|\+?=)/;
/** Text that expands to words the tool does not see. */
const EXPANSION_RE = /[$`]/;
const OPTION_PREFIX = "-";
const END_OF_OPTIONS = "--";
const PATH_SEPARATOR = "/";

const baseName = (value: string): string => value.split(PATH_SEPARATOR).at(-1) ?? "";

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
    names.push(...(name === undefined ? [] : [name]));
  }
  return names;
}

/** The names a command's make call sets (above); none for a command that runs no make. */
function makeNames(values: readonly string[], setsMakeFlags: boolean): CommandLineNames {
  const at = values.findIndex((value) => MAKE_PROGRAMS.has(baseName(value)));
  if (at < 0) {
    return NO_COMMAND_LINE_NAMES;
  }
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
  /** Whether a file sets `MAKEFLAGS` for the make calls it runs. */
  readonly setsMakeFlags: (path: string) => boolean;
}

/** Items by a key of each. */
function groupedBy<K, T>(items: readonly T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const known = groups.get(key);
    if (known === undefined) {
      groups.set(key, [item]);
    } else {
      known.push(item);
    }
  }
  return groups;
}

/** A make call that the words of a script call reach, in the script whose last command it is. */
interface PassedOnCall {
  readonly values: string[];
  /** The words the callers pass, which make reads after the script's own. */
  readonly passed: readonly string[];
  readonly path: string;
  readonly script: string | undefined;
}

/** The make calls that the words of script calls reach: the scripts' last commands. */
function passedOnCalls(outside: OutsideCommands): PassedOnCall[] {
  const lastOf = groupedBy(
    outside.commands.filter(({ isLast, script }) => isLast && script !== undefined),
    (command) => `${command.path}:${command.script}`,
  );
  const bySite = groupedBy(outside.calls.sites, (site) => site.command);
  const found: PassedOnCall[] = [];
  const passing = outside.calls.sites.filter(({ passed }) => passed.length > 0);
  const stack = passing.map((site) => ({ site, extra: site.passed }));
  const visited = new Set<ScriptCallSite>();
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const { site, extra } = next;
    for (const last of lastOf.get(`${site.manifest}:${site.name}`) ?? []) {
      const values = [...last.values, ...extra];
      found.push({ values, passed: extra, path: last.path, script: last.script });
      for (const inner of (bySite.get(last) ?? []).filter((one) => !visited.has(one))) {
        visited.add(inner);
        stack.push({ site: inner, extra });
      }
    }
  }
  return found;
}

/**
 * The package.json scripts whose make call gets command-line names from the words their callers
 * pass (`npm run gen -- V0=x` with `"gen": "make gen"`), by `manifest:script`. Run alone, such
 * a script gives make the file's values, so the value differs by the run (ADR-048, eighteenth
 * review): each gets a step at its own line, as `make gen` run alone gets one in the Makefile.
 */
export function namePassingScripts(outside: OutsideCommands): Set<string> {
  const passing = passedOnCalls(outside).filter(({ values, passed }) => {
    const names = wordNames(passed);
    const runsMake = values.some((value) => MAKE_PROGRAMS.has(baseName(value)));
    return runsMake && (names === undefined || names.length > 0);
  });
  return new Set(passing.map(({ path, script }) => `${path}:${script ?? ""}`));
}

/** The names that the make calls outside the Makefiles set on their command lines (above). */
export function commandLineOverrides(outside: OutsideCommands): CommandLineNames {
  const direct = outside.commands
    .filter(({ path }) => !outside.isMakefile(path))
    .map(({ values, path }) => ({ values, path }));
  const calls = [...direct, ...passedOnCalls(outside)].map(({ values, path }) =>
    makeNames(values, outside.setsMakeFlags(path)),
  );
  return {
    names: new Set(calls.flatMap(({ names }) => [...names])),
    isAny: calls.some(({ isAny }) => isAny),
  };
}
