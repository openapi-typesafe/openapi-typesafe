import type { TreeEntry, TreeNode } from "../domain/config-tree.js";
import type { ManualStep } from "../domain/migration-findings.js";
import { lineLocator } from "../domain/text-lines.js";
import type { DocumentReaders } from "./ports.js";
import { type AnsweredWords, type LeftWord, stepAnswers } from "./step-answers.js";
import { readingFile } from "./tool-bugs.js";
import { itemLines } from "./yaml-item-lines.js";

/**
 * Which lines of the project the manual steps cover (ADR-048, "Fail closed", accounting). A step
 * names its place by a location: a line of a file (`ci.sh:3`, or `line 3` of its own file, or a
 * line number of its own file, as a kept command string gives it), or a key of its own data file
 * (`scripts.gen`), which covers only the lines of that key's value. In a YAML file a line covers
 * the item around it (`coverLine`). A step about a file it could not read covers the whole file;
 * any other step without a location names no text, so it covers no line. There a step covers only
 * the old names and flags that it answers for (step-answers.ts). Each file is indexed
 * once (its lines, documents, keys and items), and covered lines are kept as ranges, so the work
 * grows with the files and the steps, not with their product.
 */

/** The steps of one planned file and its final text. */
export interface SteppedFile {
  readonly path: string;
  readonly text: string | undefined;
  readonly steps: readonly ManualStep[];
}

/** Whether a step of the project answers for an old name or flag on a line of a file. */
export type CoversLine = (path: string, line: number, left: LeftWord) => boolean;

/** The steps that are about a whole file the tool could not read. */
const WHOLE_FILE_STEPS: ReadonlySet<ManualStep["kind"]> = new Set([
  "config-unreadable",
  "manifest-not-read",
]);
const PATH_LINE_RE = /^(.*):(\d+)$/;
const OWN_LINE_RE = /^line (\d+)$/;
/** A key path of a data file: segments without blanks, joined by dots. */
const KEY_PATH_RE = /^\S+$/;
const KEY_SEPARATOR = ".";
const JSON_FILE_RE = /\.json5?c?$/i;
const YAML_FILE_RE = /\.ya?ml$/i;

/** The covered lines of one file: all of them, or ranges of lines. */
interface FileCover {
  isAll: boolean;
  readonly ranges: [number, number][];
}

/** The covered lines of each file for one set of words. */
type Covered = Map<string, FileCover>;

const locationOf = (step: ManualStep): string | undefined =>
  "location" in step && typeof step.location === "string" ? step.location : undefined;

/** The line of its own file that a step names by number (`command-string`), if any. */
const lineOf = (step: ManualStep): number | undefined =>
  "line" in step && typeof step.line === "number" ? step.line : undefined;

/** Adds the lines `first` to `last` of a file, or all its lines, to the covered lines. */
function cover(covered: Covered, path: string, lines: readonly [number, number] | "all"): void {
  const found = covered.get(path) ?? { isAll: false, ranges: [] };
  covered.set(path, found);
  if (lines === "all") {
    found.isAll = true;
  } else {
    found.ranges.push([lines[0], lines[1]]);
  }
}

/** A file a step's location names, indexed once for all steps that name it. */
interface Located {
  readonly path: string;
  readonly file: SteppedFile | undefined;
  readonly lineAt: () => (offset: number) => number;
  readonly documents: () => readonly TreeNode[];
  readonly keys: (map: TreeNode) => ReadonlyMap<string, TreeEntry>;
  readonly items: () => ReadonlyMap<number, readonly [number, number]>;
}

/** Caches the result of a function of no arguments. */
function once<T>(make: () => T): () => T {
  let made: { readonly value: T } | undefined;
  return () => {
    made ??= { value: make() };
    return made.value;
  };
}

/** The documents of a data file, parsed once for all its key-located steps. */
function documentsOf(file: SteppedFile | undefined, readers: DocumentReaders): readonly TreeNode[] {
  const reader = JSON_FILE_RE.test(file?.path ?? "")
    ? readers.json
    : YAML_FILE_RE.test(file?.path ?? "")
      ? readers.yaml
      : undefined;
  const read = file?.text === undefined ? undefined : reader?.read(file.text);
  return read?.kind === "read" ? read.documents : [];
}

/** The index of one file (above). */
function locatedFile(path: string, file: SteppedFile | undefined, readers: DocumentReaders) {
  const lineAt = once(() => lineLocator(file?.text ?? ""));
  const documents = once(() => documentsOf(file, readers));
  const keyMaps = new Map<TreeNode, ReadonlyMap<string, TreeEntry>>();
  const keys = (map: TreeNode) => {
    const known = keyMaps.get(map) ?? keyIndex(map);
    keyMaps.set(map, known);
    return known;
  };
  const items = once(() =>
    file?.text === undefined || !YAML_FILE_RE.test(path)
      ? new Map<number, readonly [number, number]>()
      : itemLines(file.text, documents(), lineAt()),
  );
  return { path, file, lineAt, documents, keys, items };
}

/** The entries of a map by their scalar keys. */
function keyIndex(map: TreeNode): ReadonlyMap<string, TreeEntry> {
  const index = new Map<string, TreeEntry>();
  for (const entry of map.kind === "map" ? map.entries : []) {
    if (entry.key.kind === "scalar" && !index.has(entry.key.value)) {
      index.set(entry.key.value, entry);
    }
  }
  return index;
}

/**
 * The entry of a map whose key starts the rest of a key path, the longest such key: a key may
 * hold dots itself (`"a.b"`), so each prefix that ends before a dot is tried, longest first.
 */
function entryFor(located: Located, node: TreeNode, rest: string): TreeEntry | undefined {
  const index = located.keys(node);
  for (let end = rest.length; end > 0; end = rest.lastIndexOf(KEY_SEPARATOR, end - 1)) {
    const entry = index.get(rest.slice(0, end));
    if (entry !== undefined) {
      return entry;
    }
  }
  return undefined;
}

/** The value node of a key path in a document, if the path names one. */
function nodeAt(located: Located, document: TreeNode, path: string): TreeNode | undefined {
  let node: TreeNode = document;
  let rest = path;
  for (;;) {
    const entry = entryFor(located, node, rest);
    const name = entry?.key.kind === "scalar" ? entry.key.value : undefined;
    if (entry === undefined || name === undefined) {
      return undefined;
    }
    if (rest === name) {
      return entry.value;
    }
    rest = rest.slice(name.length + KEY_SEPARATOR.length);
    node = entry.value;
  }
}

/** Covers the lines of the value that a key-located step names in its own file. */
function coverKey(covered: Covered, located: Located, keyPath: string): void {
  const node = located
    .documents()
    .map((document) => nodeAt(located, document, keyPath))
    .find((found) => found !== undefined);
  if (node === undefined || node.kind === "other") {
    return;
  }
  const lineAt = located.lineAt();
  cover(covered, located.path, [lineAt(node.start), lineAt(node.end)]);
}

/**
 * Covers a line of a file, and in a YAML file the item around it: its readers name a command,
 * a container or a CI step by one line of it (a Compose service by its `command`), and the
 * step is about the whole item.
 */
function coverLine(covered: Covered, located: Located, line: number): void {
  cover(covered, located.path, [line, line]);
  const item = located.items().get(line);
  if (item !== undefined) {
    cover(covered, located.path, item);
  }
}

type Locate = (path: string) => Located;

/** Covers what one step of a file names (above). */
function coverStep(covered: Covered, own: Located, step: ManualStep, locate: Locate) {
  const line = lineOf(step);
  if (line !== undefined) {
    coverLine(covered, own, line);
  }
  const location = locationOf(step);
  if (location === undefined) {
    if (WHOLE_FILE_STEPS.has(step.kind)) {
      cover(covered, own.path, "all");
    }
    return;
  }
  const ownLine = OWN_LINE_RE.exec(location);
  const placed = PATH_LINE_RE.exec(location);
  const file = placed === null ? undefined : locate(placed[1] ?? "");
  if (ownLine !== null) {
    coverLine(covered, own, Number(ownLine[1]));
  } else if (file?.file !== undefined) {
    coverPlaced(covered, file, Number(placed?.[2]), throughOf(step));
  } else if (own.file !== undefined && KEY_PATH_RE.test(location)) {
    // A script name may hold a colon (`gen:api`, `build:2`): a location that names no planned
    // file at a line is a key of the step's own data file.
    coverKey(covered, own, location);
  }
}

/** The location of a step's last line, for a step about a command that goes on (`through`). */
const throughOf = (step: ManualStep): string | undefined =>
  "through" in step && typeof step.through === "string" ? step.through : undefined;

/**
 * Covers a line of a file a step names, and every line of its command up to `through` when that
 * is a later line of the same file: one step covers the whole command it is about.
 */
function coverPlaced(covered: Covered, file: Located, line: number, through: string | undefined) {
  coverLine(covered, file, line);
  const last = through === undefined ? null : PATH_LINE_RE.exec(through);
  const lastLine = Number(last?.[2] ?? line);
  if (last?.[1] === file.path && lastLine > line) {
    cover(covered, file.path, [line, lastLine]);
  }
}

const KEY_SEPARATOR_MARK = "\u0000";
/** What stands for every word of a kind; it is no name and no flag. */
const ANY_WORD = "";

const answerKey = (kind: LeftWord["kind"], word: string): string =>
  `${kind}${KEY_SEPARATOR_MARK}${word}`;

/** The keys of the words that a step answers for. */
function answeredKeys(step: ManualStep): string[] {
  const answers = stepAnswers(step);
  const keysOf = (kind: LeftWord["kind"], words: AnsweredWords): string[] =>
    (words === "any" ? [ANY_WORD] : [...new Set(words)]).map((word) => answerKey(kind, word));
  return [...keysOf("name", answers.names), ...keysOf("flag", answers.flags)];
}

/** The covered lines of a file as a lookup, built once from its ranges. */
function coveredLines(found: FileCover): (line: number) => boolean {
  const last = found.ranges.reduce((most, [, end]) => Math.max(most, end), 0);
  const marks = new Int32Array(last + 2);
  for (const [first, end] of found.ranges) {
    marks[first] = (marks[first] ?? 0) + 1;
    marks[end + 1] = (marks[end + 1] ?? 0) - 1;
  }
  let open = 0;
  const lines = new Uint8Array(last + 1);
  for (let line = 0; line <= last; line += 1) {
    open += marks[line] ?? 0;
    lines[line] = open > 0 ? 1 : 0;
  }
  return (line) => found.isAll || lines[line] === 1;
}

/** The covered lines of all files for one set of words, each file's lookup built when asked. */
function coveredLookup(covered: Covered): (path: string, line: number) => boolean {
  const lookups = new Map<string, (line: number) => boolean>();
  return (path, line) => {
    const found = covered.get(path);
    if (found === undefined) {
      return false;
    }
    const lookup = lookups.get(path) ?? coveredLines(found);
    lookups.set(path, lookup);
    return lookup(line);
  };
}

/** The lines the steps of the planned files cover, for the whole project (above). */
export function stepCoverage(files: readonly SteppedFile[], readers: DocumentReaders): CoversLine {
  const coveredBy = new Map<string, Covered>();
  const byPath = new Map(files.map((file) => [file.path, file]));
  const located = new Map<string, Located>();
  const locate: Locate = (path) => {
    const made = located.get(path) ?? locatedFile(path, byPath.get(path), readers);
    located.set(path, made);
    return made;
  };
  for (const file of files) {
    readingFile(file.path, () => {
      for (const step of file.steps) {
        for (const key of answeredKeys(step)) {
          const covered: Covered = coveredBy.get(key) ?? new Map();
          coveredBy.set(key, covered);
          coverStep(covered, locate(file.path), step, locate);
        }
      }
    });
  }
  const lookups = new Map([...coveredBy].map(([key, covered]) => [key, coveredLookup(covered)]));
  return (path, line, { kind, word }) =>
    [ANY_WORD, word].some((one) => lookups.get(answerKey(kind, one))?.(path, line) === true);
}
