import { packageName } from "../domain/ci-step-files.js";
import {
  isMap,
  isScalar,
  type TreeNode,
  type TreeScalar,
  textEntries,
  valuesAt,
} from "../domain/config-tree.js";
import { lineLocator } from "../domain/text-lines.js";
import type { ManifestNames } from "../domain/workspace-packages.js";
import type { DocumentReaders } from "./ports.js";

/** The scripts of a package.json, as the command index reads them. */

const SCRIPTS_KEY = "scripts";

/** A script of a manifest: its command, and the line of the manifest it is written on. */
export interface ScriptText {
  readonly text: string;
  readonly line: number;
  /** Where a character of the command stands in the manifest. */
  readonly offsetOf: (index: number) => number;
}

/** A character of a JSON string as written, an escape as one. */
const CHARACTER_RE = /\\(?:u[\da-f]{4}|.)|./gi;

/** Where each character of a string of a manifest's text stands there. */
export function characterOffsets({ content: { start, end } }: TreeScalar, text: string) {
  const written = [...text.slice(start, end).matchAll(CHARACTER_RE)].map(({ index }) => index);
  return (index: number): number => start + (written[index] ?? end - start);
}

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

/** The scripts of a manifest text by name, and the names its calls ask for. */
export function readManifest(text: string, readers: DocumentReaders) {
  const document = manifestDocument(text, readers);
  const lineOf = lineLocator(text);
  const scripts = new Map(
    manifestScripts(document).map(({ name, value }): [string, ScriptText] => {
      const offsetOf = characterOffsets(value, text);
      return [name, { text: value.value, line: lineOf(value.start), offsetOf }];
    }),
  );
  const names: ManifestNames = {
    packageName: packageName(document),
    scripts: new Set(scripts.keys()),
  };
  return { scripts, names };
}
