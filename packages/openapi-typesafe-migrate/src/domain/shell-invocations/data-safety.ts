import { commandRoles } from "../command-roles.js";
import { appendAll } from "../list-append.js";
import { shellAssignments } from "../shell-assignments.js";
import type { Redirect } from "../shell-parser/shell-ast.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { type Destination, fileCopy } from "./data-destinations.js";
import { enumeratedNames } from "./name-enumerations.js";
import {
  beforeOpenArithmetic,
  nameOccurrences,
  pathOccurrences,
  plainParts,
  type SortedSpans,
  sortedSpans,
} from "./name-places.js";
import { WRITERS } from "./producer-texts.js";
import { isSafeProgram } from "./safe-programs.js";

/**
 * Which data is proven never to run (ADR-048, the second-shell fallback). Data that may run a
 * command gives a step unless every use of what holds it is proven safe: each place in the
 * Source that names its variable, file or function is a use the tool models as one that runs
 * nothing. The safe uses are a closed list: the write itself (`x=…`, `> F`, `f() {…}`), a
 * reader the data flow follows (`cat F`, `cp F G`, a call of `f`), a program that never runs
 * its arguments (`rm`, `wc`, `git add`, `[ … ]`, safe-programs.ts), and `echo` or `printf` whose
 * output goes nowhere that runs. Only the plain parts of an argument are safe: a command
 * substitution in it is decided by itself. A plain copy (`y=$x`) is safe when its own variable
 * is. Any other place is not proven safe, so a word the tool does not model (`cd`, `mv` of a
 * folder, `trap`, `${!n}`, a function argument, `n=x`, `for c in "${a[@]}"`) gives a step.
 */

/** A simple command of a pipeline, read in the Source, and where its output goes. */
export interface DataSite {
  readonly words: ShellCommand;
  readonly redirects: readonly Redirect[];
  readonly to: Destination;
  /** The keys of the files that `tee` after it also writes its output to. */
  readonly teeKeys: readonly string[];
  /** Whether output that goes to the script's output reaches the terminal, not a substitution. */
  readonly isTop: boolean;
  /** Whether the command is in the word of a parameter expansion, so it runs nothing there. */
  readonly isWordText?: boolean;
}

/** The uses that a reading models: commands of the Source and the names of its functions. */
export interface DataUses {
  readonly sites: DataSite[];
  readonly functionNames: Span[];
  /** The targets of the output redirects of compound commands, which write and run nothing. */
  readonly targets: Span[];
}

export const emptyUses = (): DataUses => ({ sites: [], functionNames: [], targets: [] });

/** Builtins that set variables no program gets, without options (`local -x` exports). */
const SHELL_ONLY: ReadonlySet<string> = new Set(["local", "readonly"]);
const COPIES: ReadonlySet<string> = new Set(["cp", "mv"]);
/** `printf -v` writes to a variable, which is not modelled here. */
const PRINTF_VARIABLE = "-v";
const FILE = "file:";
const FUNCTION = "function:";
const PATH_SEPARATOR = "/";
const OUTPUT_OPERATORS: ReadonlySet<string> = new Set([">", ">>", ">|", "&>", "&>>"]);
const PLAIN_NAME_RE = /^[\w.:-]+$/;
const EXPANSION_OPEN = "${";
const EQUALS = "=";
/** An assignment's value that is one variable and nothing else: `$x`, `"${x}"`. */
const COPY_RE = /^"?\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})"?$/;

/** Whether output that goes to `to` reaches nothing that runs it. */
function isQuiet(site: DataSite, isKeyLive: (key: string) => boolean): boolean {
  const { to } = site;
  if (site.teeKeys.some(isKeyLive)) {
    return false;
  }
  if (to.kind === "key") {
    return !isKeyLive(to.key);
  }
  return to.kind === "none" || (to.kind === "output" && site.isTop);
}

/** What says whether a site's arguments are safe uses. */
interface Safety {
  /** Whether the output of a writer (`echo`, `printf`) runs nothing. */
  readonly isWriterSafe: (site: DataSite) => boolean;
  /** The functions of the Source, which take the place of a program of the same name. */
  readonly functions: ReadonlySet<string>;
}

/**
 * Whether a site's arguments are uses that run nothing. An argument that sets a variable as it
 * expands (`: "${y:=$x}"`) is no safe use of any program (`maySet`).
 */
function isArgumentSafe(site: DataSite, program: number, safety: Safety) {
  const name = site.words[program]?.value ?? "";
  if (safety.functions.has(name)) {
    return false;
  }
  if (isSafeProgram(site.words, program)) {
    return true;
  }
  if (COPIES.has(name)) {
    return fileCopy(site.words) !== undefined;
  }
  const isWriter = WRITERS.has(name) && site.words[program + 1]?.value !== PRINTF_VARIABLE;
  return isWriter && safety.isWriterSafe(site);
}

/** The words of a site that name things in a use the tool models as safe. */
function safeWords(site: DataSite, safety: Safety): Span[] {
  const { words } = site;
  const spans: Span[] = shellAssignments(words).map(({ word, name: variable }) => ({
    start: word.start,
    end: word.start + variable.length,
  }));
  appendAll(spans, outputTargets(site.redirects));
  const program = commandRoles(words).program;
  const programWord = program === undefined ? undefined : words[program];
  if (program === undefined || programWord === undefined) {
    return spans;
  }
  if (PLAIN_NAME_RE.test(programWord.raw)) {
    // A call of a function is a reader that the data flow follows.
    spans.push(programWord);
  }
  if (!isArgumentSafe(site, program, safety)) {
    return spans;
  }
  const safe = beforeOpenArithmetic(words.slice(program + 1)).filter((word) => !maySet(word.raw));
  return [...spans, ...safe.flatMap(plainParts)];
}

/**
 * Whether a word may set a variable as it expands (`${y:=$x}`, `${y=$x}`): any `=` after a
 * `${` counts, which is more than the shell sets, never less.
 */
function maySet(raw: string): boolean {
  const open = raw.indexOf(EXPANSION_OPEN);
  return open !== -1 && raw.includes(EQUALS, open);
}

const isOutput = (redirect: Redirect): boolean => OUTPUT_OPERATORS.has(redirect.operator);

/** The targets of the output redirects among `redirects`. */
export const outputTargets = (redirects: readonly Redirect[]): Span[] =>
  redirects.filter(isOutput).map((redirect) => redirect.target.span);

/** The names of the functions of the Source. */
const functionsOf = (source: string, uses: DataUses): Set<string> =>
  new Set(uses.functionNames.map((name) => source.slice(name.start, name.end)));

/** Whether every place that names `name` is in a safe span. */
function isSafeName(places: readonly number[], safe: SortedSpans): boolean {
  return places.every((place) => safe.holds(place));
}

/** A file's name as the places name it: its last path segment, which a `cd` does not change. */
const fileName = (key: string): string => {
  const path = key.slice(FILE.length);
  return path.slice(path.lastIndexOf(PATH_SEPARATOR) + 1);
};

/**
 * The keys of data in files or function outputs that some word names in a use not proven safe.
 * A Source the tool does not have proves nothing safe.
 */
export function unsafeKeys(
  source: string | undefined,
  keys: readonly string[],
  uses: DataUses,
): string[] {
  if (source === undefined) {
    return [...keys];
  }
  // A writer's output that reaches a key may run (`echo g.sh > list; xargs sh < list`), so
  // only one to the terminal or nowhere names a file or a function safely.
  const safety = {
    isWriterSafe: (writer: DataSite): boolean => isQuiet(writer, () => true),
    functions: functionsOf(source, uses),
  };
  const safe = sortedSpans([
    ...uses.functionNames,
    ...uses.targets,
    ...uses.sites.flatMap((site) => safeWords(site, safety)),
  ]);
  const placesOf = keyPlaces(source, keys);
  // Keys that name the same places (`a/Makefile`, `b/Makefile`) are decided once for them all.
  const verdicts = new Map<string, boolean>();
  return keys.filter((key) => {
    const name = placeName(key);
    const isSafe = verdicts.get(name) ?? isSafeName(placesOf(name), safe);
    verdicts.set(name, isSafe);
    return !isSafe;
  });
}

/** What names a key in the Source: a file by its last path segment, a function by its name. */
const placeName = (key: string): string => (key.startsWith(FILE) ? `${FILE}${fileName(key)}` : key);

/** The places in the Source of the names of some keys, by `placeName`. */
function keyPlaces(source: string, keys: readonly string[]): (name: string) => number[] {
  const files = keys.filter((key) => key.startsWith(FILE));
  const functions = keys.filter((key) => key.startsWith(FUNCTION));
  const filePlaces = pathOccurrences(source, new Set(files.map(fileName)));
  const names = new Set(functions.map((key) => key.slice(FUNCTION.length)));
  const namePlaces = nameOccurrences(source, names);
  return (name) =>
    (name.startsWith(FILE)
      ? filePlaces.get(name.slice(FILE.length))
      : namePlaces.get(name.slice(FUNCTION.length))) ?? [];
}

/** A plain copy of one variable into another: `y=$x`, at the place of its value. */
interface Copy {
  readonly from: string;
  readonly to: string;
  readonly value: Span;
}

/**
 * The plain copies of the sites: those of an assignment alone or of `local` or `readonly`. One
 * before a program (`GIT_PAGER=$x git log`) or of `export` gives the value to programs that may
 * run it, so it is no copy but a use not proven safe.
 */
function copies(sites: readonly DataSite[]): Copy[] {
  return sites.filter(isOwnAssignment).flatMap((site) =>
    shellAssignments(site.words).flatMap(({ word, name, head }): Copy[] => {
      const match = COPY_RE.exec(word.raw.slice(head));
      const from = match?.[1] ?? match?.[2];
      const value = { start: word.start + head, end: word.end };
      return from === undefined ? [] : [{ from, to: name, value }];
    }),
  );
}

/** Whether a site only sets variables of the shell, which no program gets. */
function isOwnAssignment(site: DataSite): boolean {
  const program = commandRoles(site.words).program;
  if (program === undefined) {
    return true;
  }
  const options = site.words.slice(program + 1).filter((word) => word.value.startsWith("-"));
  return SHELL_ONLY.has(site.words[program]?.value ?? "") && options.length === 0;
}

/** What a reading needs to say which variables may hold code that runs. */
export interface VariableUses {
  readonly source: string | undefined;
  readonly names: ReadonlySet<string>;
  readonly uses: DataUses;
  readonly isKeyLive: (key: string) => boolean;
}

/**
 * The variables among `names` that some place uses in a way not proven safe, directly or
 * through a plain copy into a variable that is not safe.
 */
export function unsafeVariables({ source, names, uses, isKeyLive }: VariableUses): Set<string> {
  if (source === undefined) {
    return new Set(names);
  }
  const found = copies(uses.sites);
  const safety = {
    isWriterSafe: (writer: DataSite): boolean => isQuiet(writer, isKeyLive),
    functions: functionsOf(source, uses),
  };
  const safe = sortedSpans([
    ...uses.targets,
    ...uses.sites.flatMap((site) => safeWords(site, safety)),
  ]);
  const copied = sortedSpans(found.map((copy) => copy.value));
  const all = new Set([...names, ...found.flatMap((copy) => [copy.from, copy.to])]);
  const places = nameOccurrences(source, all);
  const isUnsafe = (place: number): boolean => !safe.holds(place) && !copied.holds(place);
  // A dump in the word of an expansion (`${GEN:+set}`) is text there, which lists nothing.
  const commands = uses.sites.filter((site) => site.isWordText !== true).map((site) => site.words);
  const listed = enumeratedNames(source, commands, all, isUnsafe);
  const unsafe = [...all].filter(
    (name) => listed.has(name) || (places.get(name) ?? []).some(isUnsafe),
  );
  return withCopiedFrom(unsafe, found);
}

/** The variables, and those copied into them, through copies of copies. */
function withCopiedFrom(names: readonly string[], found: readonly Copy[]): Set<string> {
  const sources = new Map<string, string[]>();
  for (const copy of found) {
    const list = sources.get(copy.to) ?? [];
    list.push(copy.from);
    sources.set(copy.to, list);
  }
  const all = new Set(names);
  const pending = [...names];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    for (const from of sources.get(name) ?? []) {
      if (!all.has(from)) {
        all.add(from);
        pending.push(from);
      }
    }
  }
  return all;
}
