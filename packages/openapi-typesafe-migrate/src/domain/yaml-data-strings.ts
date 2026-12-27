import type { Locate } from "./argument-findings.js";
import { type ShellTextFindings, textFindings } from "./command-migration.js";
import { isHealthCheckValue } from "./compose-healthchecks.js";
import { type DocumentString, ownerKeyOf } from "./config-documents.js";
import { type HeldValue, withHeldValues } from "./exported-values.js";
import { mayNameGenerator } from "./package-names.js";
import { PAIRED_KEYS } from "./paired-key-values.js";
import { isPlatformLabel } from "./platform-labels.js";
import { placeOf, type ScriptSpan, sourceScript } from "./shell-invocations/script-text.js";
import { dataFindings } from "./shell-policy/unread-findings.js";
import type { VariableReferences, YamlCommandFile } from "./yaml-environments.js";
import { yamlScript } from "./yaml-scripts.js";

/**
 * The strings of a YAML file that no reader of its kind reads (ADR-048, step 3 review round 7):
 * a name, a description, a label, the input of an action. They are data, and some program may
 * read them (an action runs its inputs as it likes), so none is proven safe: each command in
 * one whose program names an old package gets a step, never a rename, as data in a script does.
 * Prose (`Run openapi-typescript to …`) names no program, so it gets none, and a single word
 * is a name (a package, a label, a tool), not a command line, so it gets none either. A label
 * that the CI platform reads itself (a workflow step name, platform-labels.ts) is no data.
 */

/** A value of more than one word, which can be a command line. */
const isCommandLine = (value: string): boolean => /\S\s+\S/.test(value);

/**
 * A string as data text: its decoded value read as a script of its own, placed in the Source
 * through its map, as the readers of embedded commands read and place a `run` value.
 */
function dataText(text: string, value: DocumentString, references: VariableReferences) {
  const { script } = yamlScript(text, value, references);
  const local = { start: 0, end: script.text.length };
  const holes = script.holes.map((hole) => hole.span);
  const scriptText = { ...sourceScript(script.text, holes), map: script.map };
  const span: ScriptSpan = { script: scriptText, local, span: placeOf(scriptText, local) };
  return span;
}

/**
 * Whether a reader of the file's kind reads a string: a command, a container's keys, a health
 * check, a matrix value (whose uses decide, job-matrices.ts).
 */
function isReadByKind(value: DocumentString, kind: YamlCommandFile): boolean {
  const key = ownerKeyOf(value) ?? "";
  return (
    kind.commandKeys.has(key) ||
    PAIRED_KEYS.has(key) ||
    isHealthCheckValue(value.path) ||
    kind.jobMatrix?.layout.isMatrixPath(value.path) === true
  );
}

/** Where a data string is read: the file's text, its variable references, its places. */
interface DataPlace {
  readonly text: string;
  readonly references: VariableReferences;
  readonly locate: Locate;
  /** The exported values that a reader in another file holds (exported-value-readers.ts). */
  readonly held?: readonly HeldValue[] | undefined;
  /** The file's path, which tells its CI platform's labels (platform-labels.ts). */
  readonly file: string;
}

/**
 * The steps of the data strings of a YAML file: those at places that no reader reads. An
 * anchored string that an alias uses as a command is read there, so its written place is no data.
 */
export function dataStringFindings(
  strings: readonly DocumentString[],
  kind: YamlCommandFile,
  isReadElsewhere: (value: DocumentString) => boolean,
  { text, references, locate, held, file }: DataPlace,
): ShellTextFindings {
  const isRead = (value: DocumentString) =>
    isReadElsewhere(value) || isReadByKind(value, kind) || isPlatformLabel(file, value.path);
  const read = new Set(strings.filter(isRead).map((value) => value.start));
  // A string given at places of two classes is read twice; its steps at one offset are one step
  // (textFindings), and a file kind has a fixed few classes, so the work stays linear.
  const data = strings.filter(
    (value) =>
      !read.has(value.start) && isCommandLine(value.value) && mayNameGenerator(value.value),
  );
  const texts = data.map((value) => dataText(text, value, references));
  return textFindings(withHeldValues(dataFindings(texts, locate, text), text, held), text);
}
