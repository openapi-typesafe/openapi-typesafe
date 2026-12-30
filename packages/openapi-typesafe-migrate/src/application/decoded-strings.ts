import type { TreeNode } from "../domain/config-documents.js";
import type { DocumentPath } from "../domain/config-tree.js";
import { appendAll } from "../domain/list-append.js";
import { readToml } from "../domain/toml-reader.js";
import type { DocumentReaders } from "./ports.js";

/**
 * The strings of a data file as its format decodes them (round 25): an escape may write the old
 * name (`"openapi-typescript"` in JSON or TOML, `"openapi-typ\x65script"` in YAML), which
 * the raw text does not show. Only a text with a backslash can hold one, so only such a text is
 * parsed; a JSON or YAML file the parser rejects, or a file of another kind, gives none.
 */

/** A decoded string and where its text starts. */
export interface DecodedString {
  readonly value: string;
  readonly start: number;
  /** The key path of a value of a JSON or YAML document; a key and a TOML string have none. */
  readonly path?: DocumentPath;
}

const ESCAPE = "\\";
const JSON_FILE_RE = /\.jsonc?$/i;
const YAML_FILE_RE = /\.ya?ml$/i;
const TOML_FILE_RE = /\.toml$/i;

/** A node to read and its key path; a key has none. */
interface PlacedNode {
  readonly node: TreeNode;
  readonly path: DocumentPath | undefined;
}

/** The scalars of parsed documents, keys and values, in no set order, each value with its path. */
function treeStrings(documents: readonly TreeNode[]): DecodedString[] {
  const found: DecodedString[] = [];
  const stack: PlacedNode[] = documents.map((node) => ({ node, path: [] }));
  for (let placed = stack.pop(); placed !== undefined; placed = stack.pop()) {
    const { node, path } = placed;
    if (node.kind === "scalar") {
      found.push({ value: node.value, start: node.start, ...(path === undefined ? {} : { path }) });
    } else if (node.kind === "list") {
      appendAll(
        stack,
        node.items.map((item, index) => ({ node: item, path: [...(path ?? []), index] })),
      );
    } else if (node.kind === "map") {
      appendAll(
        stack,
        node.entries.flatMap(({ key, value }) => mapEntryNodes(key, value, path)),
      );
    }
  }
  return found;
}

/** The key of a map entry, with no path, and its value at the path of the key. */
function mapEntryNodes(key: TreeNode, value: TreeNode, path: DocumentPath | undefined) {
  const name = key.kind === "scalar" ? key.value : "";
  return [
    { node: key, path: undefined },
    { node: value, path: [...(path ?? []), name] },
  ];
}

/** The decoded strings of a file that may write some with escapes (above). */
export function decodedStrings(
  path: string,
  text: string,
  readers: DocumentReaders,
): DecodedString[] {
  return text.includes(ESCAPE) ? dataStrings(path, text, readers) : [];
}

/** The strings of a JSON, YAML or TOML file as its format decodes them, escapes or not. */
export function dataStrings(path: string, text: string, readers: DocumentReaders): DecodedString[] {
  if (TOML_FILE_RE.test(path)) {
    return readToml(text).strings;
  }
  const reader = JSON_FILE_RE.test(path)
    ? readers.json
    : YAML_FILE_RE.test(path)
      ? readers.yaml
      : undefined;
  const read = reader?.read(text);
  return read?.kind === "read" ? treeStrings(read.documents) : [];
}
