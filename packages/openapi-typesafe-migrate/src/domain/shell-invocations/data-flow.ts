import { appendAll } from "../list-append.js";
import type { StubFlow } from "../source/embedded-script.js";
import type { Span } from "../source/span.js";
import { type Destination, isImplicitlyRead, NONE, OUTPUT } from "./data-destinations.js";
import type { Descriptors } from "./descriptors.js";
import type { Written } from "./producer-texts.js";
import type { ScriptSpan, ScriptText } from "./script-text.js";

/**
 * The data of a text that may run later (ADR-048, the second-shell fallback), joined once the
 * whole text is read: texts written to a key (a file, a function's output, a variable), the
 * commands that read a key and where they send it (`cat gen.sh | sh`, `gen | sh`), and the keys
 * that run (`sh gen.sh`). A text written to a key is data that may run only when that key runs,
 * directly or through readers, so a file of docs that `git add` names stays quiet.
 */

/** Texts written to a key. */
export interface KeyedData {
  readonly key: string;
  readonly texts: readonly Written[];
}

/** A command that reads a key (a file, a function's output), and where its output goes. */
export interface DataReader {
  readonly key: string;
  readonly destination: Destination;
  /**
   * The command a pipe gives the output to, where it runs it as a script (`cat F | bash -s --
   * -it`): its words after the options are the script's parameters. A span in the Source.
   */
  readonly runner?: Span;
  /** The pipeline of the command, for one whose output fills a substitution. */
  readonly place: ScriptSpan;
}

/** What a reading finds of the data that may run later. */
export interface DataFlow {
  readonly keyed: KeyedData[];
  readonly readers: DataReader[];
  /** The keys that run: files run as scripts, variables that eval or `sh -c` expands. */
  readonly runKeys: string[];
  /**
   * Where the output and the error of the script's own commands go: the script's output and the
   * terminal, or what `exec` redirections named (`exec > gen.sh`). Set by data-texts.ts as the
   * commands are read in order.
   */
  scriptDescriptors: Descriptors;
  /**
   * Whether a later shell of the same file system runs a file key (shared-file-runs.ts): such a
   * file runs as if this text ran it last.
   */
  readonly isRunLater: (key: string) => boolean;
  /**
   * Whether a program reads a file key on its own as config, besides the names of
   * data-destinations.ts: the files a Makefile includes, for its recipes (makefile-scripts.ts).
   */
  readonly isReadAsConfig: (key: string) => boolean;
}

/** What reads the files of a script later, which its front-end knows (embedded-findings.ts). */
export interface LaterFileReads {
  /** Whether a later shell of the same file system runs a file key. */
  readonly isRunLater?: (key: string) => boolean;
  /** Whether a program reads a file key on its own as config (`DataFlow.isReadAsConfig`). */
  readonly isReadAsConfig?: (key: string) => boolean;
}

/** What the reads of a text depend on outside it (invocation-finder.ts `findInvocations`). */
export interface InvocationReads extends LaterFileReads {
  /** Whether cmd.exe may read the text (script-text.ts `ScriptText.isWindowsShell`). */
  readonly isWindowsShell?: boolean;
  /** What text read elsewhere does to the data of this text (embedded-script.ts `StubFlow`). */
  readonly flows?: readonly StubFlow[];
  /**
   * Whether the text's output is a value that may run (round 22): a make `$(shell …)` or `!=`,
   * a just backtick. What its commands write is data, never prose.
   */
  readonly isOutputValue?: boolean;
}

/**
 * Adds to a flow what text read elsewhere does to its data (embedded-script.ts `StubFlow`): the
 * keys it runs, and its possible copies as readers that send one key into another, placed where
 * the text stands in for it. Data flows join as sets, so the result is the same as a read of that
 * text in place.
 */
export function seedFlows(flow: DataFlow, script: ScriptText, flows: readonly StubFlow[]): void {
  for (const { at, runs, copies } of flows) {
    appendAll(flow.runKeys, runs);
    const span = { start: at, end: at + 1 };
    for (const { from, to } of copies) {
      const destination: Destination = { kind: "key", key: to };
      flow.readers.push({ key: from, destination, place: { script, local: span, span } });
    }
  }
}

/** No later shell runs a file: a text read on its own. */
export const NO_LATER_RUNS = (): boolean => false;

const FILE = "file:";
const ANY = "*";
/** A file key that names its files by a pattern or a mark, not as one path. */
const PATTERN_RE = /[*?[{]/;
const PATH_SEPARATOR = "/";

/**
 * Whether a file key lies under one of `folders` (`file:` for every file, `file:hooks/`): its
 * own folders are looked up one by one, so the work grows with its depth, not with `folders`.
 */
function isUnder(key: string, folders: ReadonlySet<string>): boolean {
  if (folders.has(FILE)) {
    return true;
  }
  for (let at = key.indexOf(PATH_SEPARATOR); at !== -1; at = key.indexOf(PATH_SEPARATOR, at + 1)) {
    if (folders.has(key.slice(0, at + 1))) {
      return true;
    }
  }
  return false;
}

export const emptyFlow = (
  isRunLater: (key: string) => boolean = NO_LATER_RUNS,
  isReadAsConfig: (key: string) => boolean = NO_LATER_RUNS,
): DataFlow => ({
  keyed: [],
  readers: [],
  runKeys: [],
  scriptDescriptors: { out: OUTPUT, err: NONE },
  isRunLater,
  isReadAsConfig,
});

/** Whether a program reads a file key on its own, as config, hooks or Makefile lines. */
const isConfig = (flow: DataFlow, key: string): boolean =>
  isImplicitlyRead(key) || flow.isReadAsConfig(key);

/** Whether a reader's output runs as it is written, before the keys it may reach are known. */
function runsNow(reader: DataReader, isInRunHole: (place: ScriptSpan) => boolean): boolean {
  const { kind } = reader.destination;
  return kind === "run" || kind === "shell" || (kind === "output" && isInRunHole(reader.place));
}

/** The keys that run: those run directly, and those a reader sends on to a key that runs. */
export function liveKeys(flow: DataFlow, isInRunHole: (place: ScriptSpan) => boolean): Set<string> {
  const pending = [...flow.runKeys];
  // A file that a program reads on its own runs though no command of the script names it.
  // A key that ends in `*` runs every file under its folder (`file:*` every file written).
  // A glob or a path from the script's folder (`file:**/*.sh`, round 24) may name any file the
  // script writes: the files it writes run, as for `file:*`.
  const folders = new Set(
    flow.runKeys.flatMap((key) => {
      if (key.endsWith(ANY)) {
        return [key.slice(0, -1)];
      }
      return key.startsWith(FILE) && PATTERN_RE.test(key) ? [FILE] : [];
    }),
  );
  const isRun = (key: string): boolean =>
    isConfig(flow, key) || isUnder(key, folders) || flow.isRunLater(key);
  appendAll(pending, fileKeys(flow).filter(isRun));
  for (const reader of flow.readers) {
    if (reader.destination.kind !== "key" && runsNow(reader, isInRunHole)) {
      pending.push(reader.key);
    }
  }
  return reachingKeys(flow, pending);
}

/** The keys given, and those whose readers send them on to one of them. */
function reachingKeys(flow: DataFlow, pending: string[]): Set<string> {
  const byDestination = new Map<string, DataReader[]>();
  for (const reader of flow.readers) {
    if (reader.destination.kind === "key") {
      const readers = byDestination.get(reader.destination.key) ?? [];
      readers.push(reader);
      byDestination.set(reader.destination.key, readers);
    }
  }
  const reached = new Set<string>();
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    if (!reached.has(key)) {
      reached.add(key);
      appendAll(
        pending,
        (byDestination.get(key) ?? []).map((reader) => reader.key),
      );
    }
  }
  return reached;
}

/**
 * The texts written to files that a program reads on its own, as config or hooks (`.git/…`,
 * `.npmrc`), and to keys sent on to them: no command of the script names them, and the program
 * reads them as config, not as a script, so every old name in them may run.
 */
export function configData(flow: DataFlow): readonly Written[] {
  const reached = reachingKeys(
    flow,
    fileKeys(flow).filter((key) => isConfig(flow, key)),
  );
  return flow.keyed.flatMap((keyed) => (reached.has(keyed.key) ? keyed.texts : []));
}

/** The keys of the files that a flow writes, which a run of every file runs. */
function fileKeys(flow: DataFlow): string[] {
  const destinations = flow.readers.map((reader) => reader.destination);
  return [
    ...flow.keyed.map((keyed) => keyed.key),
    ...destinations.flatMap((destination) => (destination.kind === "key" ? [destination.key] : [])),
  ].filter((key) => key.startsWith(FILE));
}

/** The texts written to keys that run. */
export function liveData(
  flow: DataFlow,
  isInRunHole: (place: ScriptSpan) => boolean,
): readonly Written[] {
  const live = liveKeys(flow, isInRunHole);
  return flow.keyed.flatMap((keyed) => (live.has(keyed.key) ? keyed.texts : []));
}

/** Holes of one script sorted by start, each with the hole that holds it. */
interface NestedHoles {
  readonly sorted: readonly ScriptSpan[];
  readonly parents: readonly number[];
}

/** The holes sorted by start, and the parent of each: the nearest earlier hole that holds it. */
function nestedHoles(holes: ScriptSpan[]): NestedHoles {
  const sorted = holes.sort((left, right) => left.local.start - right.local.start);
  const parents: number[] = [];
  const open: number[] = [];
  sorted.forEach((hole, index) => {
    // Holes that end together are the same hole found twice (a substitution's closing `)` ends
    // one hole only), so whether `<` or `<=` pops one of them, the walk out finds the same holes.
    while (
      open.length > 0 &&
      (sorted[open.at(-1) as number] as ScriptSpan).local.end < hole.local.end
    ) {
      open.pop();
    }
    parents.push(open.at(-1) ?? -1);
    open.push(index);
  });
  return { sorted, parents };
}

/**
 * Whether places lie in holes, for holes of one script that nest or follow each other, as
 * substitutions do: holes sorted by start, and a walk out from the last that starts before a
 * place, through the holes that hold it, as deep as substitutions nest.
 */
export function containment(holes: readonly ScriptSpan[]): (place: ScriptSpan) => boolean {
  const byScript = new Map<ScriptText, ScriptSpan[]>();
  for (const hole of holes) {
    const list = byScript.get(hole.script) ?? [];
    list.push(hole);
    byScript.set(hole.script, list);
  }
  const nested = new Map([...byScript].map(([script, list]) => [script, nestedHoles(list)]));
  return (place) => {
    const found = nested.get(place.script);
    return found !== undefined && isContained(found, place);
  };
}

/** The index of the last hole that starts at or before `start`, or -1. */
function lastStartingBy(sorted: readonly ScriptSpan[], start: number): number {
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] as ScriptSpan).local.start <= start) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low - 1;
}

/** Whether a hole holds a place: the last that starts before it, or a hole that holds that one. */
function isContained({ sorted, parents }: NestedHoles, place: ScriptSpan): boolean {
  for (
    let index = lastStartingBy(sorted, place.local.start);
    index >= 0;
    index = parents[index] ?? -1
  ) {
    // A command in a hole ends before the hole's closing `)` or backquote, so `>=` and `>` agree;
    // `>=` says what is meant: the hole reaches at least as far as the command.
    if ((sorted[index] as ScriptSpan).local.end >= place.local.end) {
      return true;
    }
  }
  return false;
}
