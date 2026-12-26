import type { TreeNode } from "../domain/config-documents.js";
import { tomlStrings } from "../domain/toml-lists.js";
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
}

const ESCAPE = "\\";
const JSON_FILE_RE = /\.jsonc?$/i;
const YAML_FILE_RE = /\.ya?ml$/i;
const TOML_FILE_RE = /\.toml$/i;

/** The scalars of parsed documents, keys and values, in no set order. */
function treeStrings(documents: readonly TreeNode[]): DecodedString[] {
  const found: DecodedString[] = [];
  const stack = [...documents];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.kind === "scalar") {
      found.push({ value: node.value, start: node.start });
    } else if (node.kind === "list") {
      stack.push(...node.items);
    } else if (node.kind === "map") {
      stack.push(...node.entries.flatMap(({ key, value }) => [key, value]));
    }
  }
  return found;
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
    return tomlStrings(text);
  }
  const reader = JSON_FILE_RE.test(path)
    ? readers.json
    : YAML_FILE_RE.test(path)
      ? readers.yaml
      : undefined;
  const read = reader?.read(text);
  return read?.kind === "read" ? treeStrings(read.documents) : [];
}
