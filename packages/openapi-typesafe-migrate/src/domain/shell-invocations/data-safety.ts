import { commandRoles } from "../command-roles.js";
import { shellAssignments } from "../shell-assignments.js";
import type { Redirect } from "../shell-parser/shell-ast.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { type Destination, fileCopy } from "./data-destinations.js";
import { DROPS } from "./data-sinks.js";
import { nameOccurrences, pathOccurrences, type SortedSpans, sortedSpans } from "./name-places.js";

/**
 * Which data is proven never to run (ADR-048, the second-shell fallback). Data that may run a
 * command gives a step unless every use of what holds it is proven safe: each place in the
 * Source that names its variable, file or function is a use the tool models as one that runs
 * nothing. The safe uses are a closed list: the write itself (`x=…`, `> F`, `f() {…}`), a
 * reader the data flow follows (`cat F`, `cp F G`, a call of `f`), a program that never runs
 * its arguments (`git`, `rm`, `wc`, `curl`, `[ … ]`), and `echo` or `printf` whose output goes
 * nowhere that runs. A plain copy (`y=$x`) is safe when its own variable is. Any other place is
 * not proven safe, so a word the tool does not model (`cd`, `mv` of a folder, `trap`, `${!n}`,
 * a function argument, `n=x`, `for c in "${a[@]}"`) gives a step.
 */

/** A simple command of a pipeline, read in the Source, and where its output goes. */
export interface DataSite {
  readonly words: ShellCommand;
  readonly redirects: readonly Redirect[];
  readonly to: Destination;
  /** Whether output that goes to the script's output reaches the terminal, not a substitution. */
  readonly isTop: boolean;
}

/** The uses that a reading models: commands of the Source and the names of its functions. */
export interface DataUses {
  readonly sites: DataSite[];
  readonly functionNames: Span[];
}

export const emptyUses = (): DataUses => ({ sites: [], functionNames: [] });

/**
 * Programs that never run the files or values they name. An argument that sets a variable as it
 * expands (`: "${y:=$x}"`) is no safe use of any program (`maySet`).
 */
const SAFE_PROGRAMS: ReadonlySet<string> = new Set([
  ...DROPS,
  ...["git", "rm", "ls", "touch", "chmod", "mkdir", "prettier", "test", "[", "cat", "tee"],
]);
const COPIES: ReadonlySet<string> = new Set(["cp", "mv"]);
const WRITERS: ReadonlySet<string> = new Set(["echo", "printf"]);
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
  if (to.kind === "key") {
    return !isKeyLive(to.key);
  }
  return to.kind === "none" || (to.kind === "output" && site.isTop);
}

/** Whether the output of a writer (`echo`, `printf`) runs nothing. */
type WriterSafety = (site: DataSite) => boolean;

/** Whether a site's arguments are uses that run nothing. */
function isArgumentSafe(site: DataSite, program: number, isWriterSafe: WriterSafety) {
  const name = site.words[program]?.value ?? "";
  if (SAFE_PROGRAMS.has(name)) {
    return true;
  }
  if (COPIES.has(name)) {
    return fileCopy(site.words) !== undefined;
  }
  const isWriter = WRITERS.has(name) && site.words[program + 1]?.value !== PRINTF_VARIABLE;
  return isWriter && isWriterSafe(site);
}

/** The words of a site that name things in a use the tool models as safe. */
function safeWords(site: DataSite, isWriterSafe: WriterSafety): Span[] {
  const { words } = site;
  const spans: Span[] = shellAssignments(words).map(({ word, name: variable }) => ({
    start: word.start,
    end: word.start + variable.length,
  }));
  spans.push(...site.redirects.filter(isOutput).map((redirect) => redirect.target.span));
  const program = commandRoles(words).program;
  const programWord = program === undefined ? undefined : words[program];
  if (program === undefined || programWord === undefined) {
    return spans;
  }
  if (PLAIN_NAME_RE.test(programWord.raw)) {
    // A call of a function is a reader that the data flow follows.
    spans.push(programWord);
  }
  if (!isArgumentSafe(site, program, isWriterSafe)) {
    return spans;
  }
  return [...spans, ...words.slice(program + 1).filter((word) => !maySet(word.raw))];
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
  const isWriterSafe = (writer: DataSite): boolean => isQuiet(writer, () => true);
  const safe = sortedSpans([
    ...uses.functionNames,
    ...uses.sites.flatMap((site) => safeWords(site, isWriterSafe)),
  ]);
  const files = keys.filter((key) => key.startsWith(FILE));
  const functions = keys.filter((key) => key.startsWith(FUNCTION));
  const filePlaces = pathOccurrences(source, new Set(files.map(fileName)));
  const names = new Set(functions.map((key) => key.slice(FUNCTION.length)));
  const namePlaces = nameOccurrences(source, names);
  return keys.filter((key) => {
    const places = key.startsWith(FILE)
      ? filePlaces.get(fileName(key))
      : namePlaces.get(key.slice(FUNCTION.length));
    return !isSafeName(places ?? [], safe);
  });
}

/** A plain copy of one variable into another: `y=$x`, at the place of its value. */
interface Copy {
  readonly from: string;
  readonly to: string;
  readonly value: Span;
}

/** The plain copies of the sites. */
function copies(sites: readonly DataSite[]): Copy[] {
  return sites.flatMap((site) =>
    shellAssignments(site.words).flatMap(({ word, name, head }): Copy[] => {
      const match = COPY_RE.exec(word.raw.slice(head));
      const from = match?.[1] ?? match?.[2];
      const value = { start: word.start + head, end: word.end };
      return from === undefined ? [] : [{ from, to: name, value }];
    }),
  );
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
  const safe = sortedSpans(
    uses.sites.flatMap((site) => safeWords(site, (writer) => isQuiet(writer, isKeyLive))),
  );
  const copied = sortedSpans(found.map((copy) => copy.value));
  const all = new Set([...names, ...found.flatMap((copy) => [copy.from, copy.to])]);
  const places = nameOccurrences(source, all);
  const unsafe = [...all].filter((name) =>
    (places.get(name) ?? []).some((place) => !safe.holds(place) && !copied.holds(place)),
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
