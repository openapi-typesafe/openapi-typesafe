import type { TreeNode } from "../domain/config-documents.js";
import { GENERATOR_COMMAND } from "../domain/package-names.js";
import { InlineLists, type ListItem } from "./inline-lists.js";
import type { DocumentReaders } from "./ports.js";

/**
 * Commands written as lists of strings in data files (rounds 23 and 24): a `fly.toml` process
 * `["npx", "openapi-typescript", "a.yaml"]`, a pm2 `args` list, a JSON `cmd: [...]`, a YAML
 * flow or block list, nested lists. The items of one list are the words of one command when the
 * old name is an item after a launcher (`npx`, `yarn`, `pnpm exec`, `npm exec --`, `node` with a
 * path; options between), or the first item, run by its path or with an option after it. A
 * list of names (`["openapi-typescript", "openapi-fetch"]`) or a name and a file is data.
 * JSON (with comments) and YAML are read by the project's parsers, so comments, nesting and
 * escapes are theirs; TOML, JSON5 and a file the parser rejects are scanned (inline-lists.ts).
 */

/** The launchers that run a package by its name, as list items. */
const LAUNCHERS: ReadonlySet<string> = new Set([
  ...["npx", "bunx", "pnpx", "dlx", "exec", "x"],
  ...["yarn", "pnpm"],
]);
/** `node` runs a file: the old name is run by it only as a path (`node_modules/.bin/…`). */
const PATH_LAUNCHERS: ReadonlySet<string> = new Set(["node"]);
const OPTION = "-";
const PATH_SEPARATOR = "/";
const NEWLINE = "\n";
const JSON_FILE_RE = /\.jsonc?$/i;
const YAML_FILE_RE = /\.ya?ml$/i;
/** A YAML block list item: `- npx` or `- "npx"`, with its indent and its text. */
const BLOCK_ITEM_RE = /^([ \t]*)-[ \t]+(\S.*)$/;
const QUOTES: ReadonlySet<string> = new Set(['"', "'"]);

/** The base name of an item that names a program by its path. */
const baseName = (value: string): string => value.split(PATH_SEPARATOR).at(-1) ?? "";
const isPath = (value: string): boolean => value.includes(PATH_SEPARATOR);

/** The launcher before the item at `index`, past the options between them. */
function launcherBefore(items: readonly ListItem[], index: number): string | undefined {
  let before = index - 1;
  while (before >= 0 && items[before]?.value.startsWith(OPTION) === true) {
    before -= 1;
  }
  return items[before]?.value;
}

/** Whether the item at `index` starts the command of the old generator (above). */
function isCommandAt(items: readonly ListItem[], index: number): boolean {
  const value = items[index]?.value ?? "";
  if (baseName(value) !== GENERATOR_COMMAND) {
    return false;
  }
  const launcher = baseName(launcherBefore(items, index) ?? "");
  if (LAUNCHERS.has(launcher) || (PATH_LAUNCHERS.has(launcher) && isPath(value))) {
    return true;
  }
  const hasOption = items.slice(index + 1).some((item) => item.value.startsWith(OPTION));
  return index === 0 && (isPath(value) || hasOption);
}

/** The first line of a list whose items form a command of the old generator, or undefined. */
const commandLineOf = (items: readonly ListItem[]): number | undefined =>
  items.find((_, index) => isCommandAt(items, index))?.line;

/** The 1-based line of each offset of a text, by a search of its line starts. */
function lineFinder(text: string): (offset: number) => number {
  const starts = [0];
  for (let at = text.indexOf(NEWLINE); at !== -1; at = text.indexOf(NEWLINE, at + 1)) {
    starts.push(at + 1);
  }
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      [low, high] = (starts[middle] ?? 0) <= offset ? [middle, high] : [low, middle - 1];
    }
    return low + 1;
  };
}

/** A node of a parsed document, with the launcher a sibling entry names for a list. */
interface PlacedNode {
  readonly node: TreeNode;
  readonly launcher?: ListItem | undefined;
}

/**
 * The launcher that a map's scalar entry names (`"script": "npx"`): a list beside it is the
 * rest of its command (a pm2 app's `args`), as the round 23 scan read it across the keys.
 */
function siblingLauncher(node: Extract<TreeNode, { kind: "map" }>, lineOf: LineOf) {
  const entry = node.entries.find(
    ({ value }) => value.kind === "scalar" && LAUNCHERS.has(baseName(value.value)),
  );
  const value = entry?.value;
  return value?.kind === "scalar" ? { value: value.value, line: lineOf(value.start) } : undefined;
}

type LineOf = (offset: number) => number;

/** The items of a list as words, the sibling launcher first when there is one. */
function listItems(placed: PlacedNode, lineOf: LineOf): ListItem[] {
  const { node, launcher } = placed;
  const items =
    node.kind === "list"
      ? node.items.map((item) =>
          item.kind === "scalar"
            ? { value: item.value, line: lineOf(item.start) }
            : { value: "", line: 0 },
        )
      : [];
  return launcher === undefined ? items : [launcher, ...items];
}

/** The first line of a list of the parsed documents that holds a command, or undefined. */
function treeCommandLine(documents: readonly TreeNode[], text: string): number | undefined {
  const lineOf = lineFinder(text);
  const found: number[] = [];
  const stack: PlacedNode[] = documents.map((node) => ({ node }));
  for (let placed = stack.pop(); placed !== undefined; placed = stack.pop()) {
    const { node } = placed;
    if (node.kind === "map") {
      const launcher = siblingLauncher(node, lineOf);
      stack.push(...node.entries.map((entry) => ({ node: entry.value, launcher })));
    } else if (node.kind === "list") {
      stack.push(...node.items.map((item) => ({ node: item })));
      const line = commandLineOf(listItems(placed, lineOf));
      found.push(...(line === undefined ? [] : [line]));
    }
  }
  return found.length === 0 ? undefined : Math.min(...found);
}

/** A scalar without the quotes around it. */
function unquoted(value: string): string {
  const first = value[0] ?? "";
  const isQuoted = QUOTES.has(first) && value.length > 1 && value.endsWith(first);
  return isQuoted ? value.slice(1, -1) : value;
}

/** The first line of a YAML block list (`- npx` lines of one indent) that holds a command. */
function blockCommandLine(lines: readonly string[]): number | undefined {
  let items: ListItem[] = [];
  let indent: string | undefined;
  for (const [index, line] of [...lines, ""].entries()) {
    const item = BLOCK_ITEM_RE.exec(line);
    if (item === null || item[1] !== indent) {
      const found = commandLineOf(items);
      if (found !== undefined) {
        return found;
      }
      items = [];
    }
    indent = item?.[1];
    if (item !== null) {
      items.push({ value: unquoted((item[2] ?? "").trim()), line: index + 1 });
    }
  }
  return undefined;
}

/** The first line of a text no parser reads where a list holds a command (inline-lists.ts). */
function scannedCommandLine(text: string): number | undefined {
  const inline = new InlineLists(text).firstLine(commandLineOf);
  const block = blockCommandLine(text.split(NEWLINE));
  const found = [inline, block].filter((line): line is number => line !== undefined);
  return found.length === 0 ? undefined : Math.min(...found);
}

/** The parser of the project for a file, by its extension; none for TOML, JSON5 and others. */
function readerOf(path: string, readers: DocumentReaders) {
  if (JSON_FILE_RE.test(path)) {
    return readers.json;
  }
  return YAML_FILE_RE.test(path) ? readers.yaml : undefined;
}

/**
 * The first line of a text where a list of strings holds a command of the old generator, or
 * undefined (above). `path` chooses the parser.
 */
export function commandArrayLine(
  path: string,
  text: string,
  readers: DocumentReaders,
): number | undefined {
  if (!text.includes(GENERATOR_COMMAND)) {
    return undefined;
  }
  const read = readerOf(path, readers)?.read(text);
  return read?.kind === "read" ? treeCommandLine(read.documents, text) : scannedCommandLine(text);
}
