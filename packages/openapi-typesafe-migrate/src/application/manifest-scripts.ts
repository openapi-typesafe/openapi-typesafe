import {
  isMap,
  isScalar,
  type TreeNode,
  type TreeScalar,
  textEntries,
  valuesAt,
} from "../domain/config-tree.js";
import type { DocumentReaders } from "./ports.js";

/** The scripts of a package.json, as the command index reads them. */

const SCRIPTS_KEY = "scripts";

/** A script of a manifest: its command, and the line of the manifest it is written on. */
export interface ScriptText {
  readonly text: string;
  readonly line: number;
}

export const scriptText = (value: TreeScalar, lineOf: (offset: number) => number): ScriptText => ({
  text: value.value,
  line: lineOf(value.start),
});

/** The document of a manifest text, or undefined for one that does not parse. */
export function manifestDocument(text: string, readers: DocumentReaders): TreeNode | undefined {
  const read = readers.json.read(text);
  return read.kind === "read" ? read.documents[0] : undefined;
}

/** The scripts of a manifest, by name, with where each command string starts. */
export function manifestScripts(document: TreeNode | undefined) {
  if (!isMap(document)) {
    return [];
  }
  return valuesAt(document, SCRIPTS_KEY)
    .filter(isMap)
    .flatMap(textEntries)
    .flatMap(({ key, value }) => (isScalar(value) ? [{ name: key.value, value }] : []));
}
