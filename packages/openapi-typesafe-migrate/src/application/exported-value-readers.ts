import {
  type ExportingFormat,
  generatorExports,
  type HeldValue,
} from "../domain/exported-values.js";
import type { ManualStep } from "../domain/migration-findings.js";
import { lineLocator } from "../domain/text-lines.js";
import { environmentUseIn } from "../domain/value-uses.js";
import type { ProjectFiles } from "./ports.js";
import {
  baseName,
  extensionOf,
  isDockerfileName,
  isShellScriptPath,
  JUSTFILE_NAMES,
  LOCK_FILES,
  YAML_EXTENSIONS,
} from "./project-file-names.js";

/**
 * The one place that decides, for every format, which exported values a reader holds (ADR-048,
 * round 27). A value that names the generator and leaves its file through an environment
 * (exported-values.ts) has as readers all texts of the project that use its name without
 * setting it (value-uses.ts). With one, the value is kept: its file gets the span to keep, with
 * the reader named, and the reader's file a `value-reader` step that names the value.
 */

/** What the project's exported values give: the spans each file keeps, and the readers' steps. */
export interface ValueReaderPlan {
  readonly held: ReadonlyMap<string, readonly HeldValue[]>;
  readonly steps: ReadonlyMap<string, readonly ManualStep[]>;
}

const NO_PLAN: ValueReaderPlan = { held: new Map(), steps: new Map() };

/** The format of a file whose values reach programs it does not hold, or undefined. */
function exportingFormat(path: string): ExportingFormat | undefined {
  const name = baseName(path);
  if (JUSTFILE_NAMES.has(name)) {
    return "justfile";
  }
  if (isDockerfileName(name)) {
    return "dockerfile";
  }
  return YAML_EXTENSIONS.has(extensionOf(path)) ? "yaml" : undefined;
}

/** The text of a file, or undefined where it was not read. */
async function textOf(files: ProjectFiles, path: string): Promise<string | undefined> {
  const read = await files.read(path);
  return read.kind === "read" ? read.text : undefined;
}

/** A value of a file that names the generator, as found, with where it is written. */
interface FoundExport {
  readonly path: string;
  readonly name: string;
  readonly span: HeldValue["span"];
  readonly location: string;
}

/** The exported values of the project's files that name the generator. */
async function projectExports(paths: readonly string[], files: ProjectFiles) {
  const found: FoundExport[] = [];
  for (const path of paths) {
    const format = exportingFormat(path);
    const text = format === undefined ? undefined : await textOf(files, path);
    if (format === undefined || text === undefined) {
      continue;
    }
    const lineOf = lineLocator(text);
    for (const { name, span } of generatorExports(format, text)) {
      found.push({ path, name, span, location: `${path}:${lineOf(span.start)}` });
    }
  }
  return found;
}

/** The first reader of a name among the texts of files other than its own, as `file:line`. */
function firstReader(name: string, own: string, texts: ReadonlyMap<string, string>) {
  for (const [path, text] of texts) {
    const at = path === own ? undefined : environmentUseIn(text, name, isShellScriptPath(path));
    if (at !== undefined) {
      return { path, location: `${path}:${lineLocator(text)(at)}` };
    }
  }
  return undefined;
}

/** The texts of the project's files, lock files left out: they set and read no environment. */
async function projectTexts(paths: readonly string[], files: ProjectFiles) {
  const texts = new Map<string, string>();
  for (const path of paths.filter((one) => !LOCK_FILES.has(baseName(one)))) {
    const text = await textOf(files, path);
    if (text !== undefined) {
      texts.set(path, text);
    }
  }
  return texts;
}

/** Adds an item to the list of a key. */
function addTo<T>(map: Map<string, T[]>, key: string, item: T): void {
  map.set(key, [...(map.get(key) ?? []), item]);
}

/** The exported values of the project that a reader holds (above). */
export async function planValueReaders(
  paths: readonly string[],
  files: ProjectFiles,
): Promise<ValueReaderPlan> {
  const exports = await projectExports(paths, files);
  if (exports.length === 0) {
    return NO_PLAN;
  }
  const texts = await projectTexts(paths, files);
  const held = new Map<string, HeldValue[]>();
  const steps = new Map<string, ManualStep[]>();
  for (const { path, name, span, location } of exports) {
    const reader = firstReader(name, path, texts);
    if (reader !== undefined) {
      addTo(held, path, { span, readBy: reader.location });
      const step: ManualStep = {
        kind: "value-reader",
        location: reader.location,
        variable: name,
        keptAt: location,
      };
      addTo(steps, reader.path, step);
    }
  }
  return { held, steps };
}
