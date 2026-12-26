import type { TreeEntry, TreeNode } from "../domain/config-tree.js";
import type { ManualStep } from "../domain/migration-findings.js";
import { lineFinder } from "./command-arrays.js";
import type { DocumentReaders } from "./ports.js";
import { readingFile } from "./tool-bugs.js";

/**
 * Which lines of the project the manual steps cover (ADR-048, "Fail closed", accounting). A step
 * names its place by a location: a line of a file (`ci.sh:3`, or `line 3` of its own file, or a
 * line number of its own file, as a kept command string gives it), or a key of its own data file
 * (`scripts.gen`), which covers only the lines of that key's value. In a YAML file a line covers
 * the item around it (`coverLine`). A step about a file it could not read covers the whole file;
 * any other step without a location names no text, so it covers no line. Each file is indexed
 * once (its lines, documents, keys and items), and covered lines are kept as ranges, so the work
 * grows with the files and the steps, not with their product.
 */

/** The steps of one planned file and its final text. */
export interface SteppedFile {
  readonly path: string;
  readonly text: string | undefined;
  readonly steps: readonly ManualStep[];
}

/** Whether a line of a file is covered by a step of the project. */
export type CoversLine = (path: string, line: number) => boolean;

/** The steps that are about a whole file the tool could not read. */
const WHOLE_FILE_STEPS: ReadonlySet<ManualStep["kind"]> = new Set([
  "config-unreadable",
  "manifest-not-read",
]);
const PATH_LINE_RE = /^(.*):(\d+)$/;
const OWN_LINE_RE = /^line (\d+)$/;
/** A key path of a data file: segments without blanks, joined by dots. */
const KEY_PATH_RE = /^[^\s:]+$/;
const KEY_SEPARATOR = ".";
const JSON_FILE_RE = /\.json5?c?$/i;
const YAML_FILE_RE = /\.ya?ml$/i;
const NEWLINE = "\n";
/** What starts a YAML line before its content: the indent and list dashes. */
const LINE_PREFIX_CHARACTERS: ReadonlySet<string> = new Set([" ", "\t", "-"]);

/** The covered lines of one file: all of them, or ranges of lines. */
interface FileCover {
  isAll: boolean;
  readonly ranges: [number, number][];
}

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
  const lineAt = once(() => lineFinder(file?.text ?? ""));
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

/** The maps below the roots of documents, in document order (outer before inner). */
function itemMaps(documents: readonly TreeNode[]): TreeNode[] {
  const found: TreeNode[] = [];
  const pending: [TreeNode, boolean][] = documents.map((root) => [root, true]);
  pending.reverse();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [node, isRoot] = next;
    if (node.kind === "map" && !isRoot) {
      found.push(node);
    }
    const children = node.kind === "map" ? node.entries.map(({ value }) => value) : [];
    const inner = node.kind === "list" ? [...node.items] : children;
    pending.push(...inner.reverse().map((child): [TreeNode, boolean] => [child, false]));
  }
  return found.sort((one, other) => one.start - other.start);
}

/**
 * The lines of the innermost item around each line of a YAML text: the innermost map below a
 * root that holds the line's content (after its indent and dashes). One sweep over the lines
 * with a stack of the maps open at each offset; the maps nest, so the top is the innermost.
 */
function itemLines(text: string, documents: readonly TreeNode[], lineAt: (at: number) => number) {
  const maps = itemMaps(documents);
  const items = new Map<number, readonly [number, number]>();
  const open: TreeNode[] = [];
  let next = 0;
  let start = 0;
  for (let line = 1; start <= text.length; line += 1) {
    let content = start;
    while (LINE_PREFIX_CHARACTERS.has(text[content] ?? "")) {
      content += 1;
    }
    for (; next < maps.length && (maps[next]?.start ?? 0) <= content; next += 1) {
      open.push(maps[next] as TreeNode);
    }
    while (open.length > 0 && (open.at(-1)?.end ?? 0) < content) {
      open.pop();
    }
    const item = open.at(-1);
    if (item !== undefined) {
      items.set(line, [lineAt(item.start), lineAt(item.end)]);
    }
    const end = text.indexOf(NEWLINE, start);
    start = end === -1 ? text.length + 1 : end + 1;
  }
  return items;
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
  if (ownLine !== null) {
    coverLine(covered, own, Number(ownLine[1]));
  } else if (placed !== null) {
    coverLine(covered, locate(placed[1] ?? ""), Number(placed[2]));
  } else if (own.file !== undefined && KEY_PATH_RE.test(location)) {
    coverKey(covered, own, location);
  }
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

/** The lines the steps of the planned files cover, for the whole project (above). */
export function stepCoverage(files: readonly SteppedFile[], readers: DocumentReaders): CoversLine {
  const covered: Covered = new Map();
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
        coverStep(covered, locate(file.path), step, locate);
      }
    });
  }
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
