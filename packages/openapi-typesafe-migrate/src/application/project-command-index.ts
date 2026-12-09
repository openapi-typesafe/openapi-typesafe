import type { DocumentString } from "../domain/config-documents.js";
import { HEAD_KEYS, isMap, isScalar, textEntries, valuesAt } from "../domain/config-tree.js";
import {
  dockerfileCommandTexts,
  justfileRecipeTexts,
  makefileRecipeTexts,
} from "../domain/file-command-texts.js";
import { folderFrom } from "../domain/github-env-scripts.js";
import { ScriptCallIndex } from "../domain/package-script-sites.js";
import {
  fileCommands,
  type PlacedCommandText,
  type ProjectCommand,
} from "../domain/project-commands.js";
import { isPending, type ReadContext, readRound } from "./makefile-read-context.js";
import type { DocumentReaders } from "./ports.js";
import {
  baseName,
  DOCKERFILE_NAMES,
  isCiConfigFile,
  isMakefilePath,
  isShellScriptPath,
  JUSTFILE_NAMES,
  MANIFEST_FILE,
} from "./project-file-names.js";
import type { CiCallers } from "./yaml-callers-reach.js";
import { isComposeFile } from "./yaml-file-kinds.js";

/**
 * The commands of the project's files that may run make or a package.json script, read once
 * for the whole project when a reader first needs them (ADR-048, eighteenth review): CI and
 * Compose files by their command strings, manifests by their scripts, shell scripts whole,
 * Makefile and justfile recipes, Dockerfile instructions (project-commands.ts).
 */

/** The commands of the project, the calls of its scripts, and its files that set MAKEFLAGS. */
export interface ProjectCommandIndex {
  readonly commands: readonly ProjectCommand[];
  readonly calls: ScriptCallIndex;
  /** The scripts of each manifest, by name, with their commands. */
  readonly manifests: ReadonlyMap<string, ReadonlyMap<string, string>>;
  readonly setsMakeFlags: (path: string) => boolean;
}

/** What the index reads files with. */
export interface CommandIndexReading {
  readonly context: ReadContext;
  readonly readers: DocumentReaders;
  readonly ciCallers?: CiCallers | undefined;
}

const SCRIPTS_KEY = "scripts";
const PATH_SEPARATOR = "/";
const PATH_KEY_SEPARATOR = "\u0000";
const WORKING_DIRECTORY = "working-directory";
const JOB_PATH_LENGTH = 2;
const DEFAULTS_RUN = ["defaults", "run", WORKING_DIRECTORY];
const MAKE_FLAGS_RE = /\b(?:GNU)?MAKEFLAGS\b|\bMFLAGS\b/;

const folderOf = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf(PATH_SEPARATOR), 0));

const isManifest = (path: string): boolean => baseName(path) === MANIFEST_FILE;
const isYamlCommandFile = (path: string): boolean => isCiConfigFile(path) || isComposeFile(path);

/** Whether a project file may hold commands the index reads. */
const holdsCommands = (path: string): boolean =>
  isYamlCommandFile(path) ||
  isManifest(path) ||
  isShellScriptPath(path) ||
  isMakefilePath(path) ||
  JUSTFILE_NAMES.has(baseName(path)) ||
  DOCKERFILE_NAMES.has(baseName(path));

/** The scripts of a manifest text, by name, with where each command string starts. */
function manifestScripts(text: string, readers: DocumentReaders) {
  const read = readers.json.read(text);
  const document = read.kind === "read" ? read.documents[0] : undefined;
  if (!isMap(document)) {
    return [];
  }
  return valuesAt(document, SCRIPTS_KEY)
    .filter(isMap)
    .flatMap(textEntries)
    .flatMap(({ key, value }) => (isScalar(value) ? [{ name: key.value, value }] : []));
}

/** A folder that a `working-directory` names from the project root, or undefined. */
function namedFolder(written: string | undefined): string | undefined {
  return written === undefined ? "" : folderFrom("", written);
}

/**
 * The folder a CI command string runs in: its step's (a `working-directory` beside it), its
 * job's or the workflow's default. The places are read by their parent and their first keys,
 * never by their whole key path: a string nested N levels deep (a chain of aliased lists) would
 * build a path of N keys for each of N strings.
 */
function yamlFolders(strings: readonly DocumentString[]) {
  const named = strings.filter(({ place }) => place.key === WORKING_DIRECTORY);
  const besides = new Map(named.map(({ place, value }) => [place.parent, value]));
  const byHead = new Map(named.map(({ place, value }) => [keyOf(place.head), value]));
  const at = (...keys: (string | number)[]) =>
    keys.length > HEAD_KEYS ? undefined : byHead.get(keyOf(keys));
  return ({ place }: DocumentString): string | undefined =>
    namedFolder(
      (place.parent === undefined ? undefined : besides.get(place.parent)) ??
        at(...place.head.slice(0, JOB_PATH_LENGTH), ...DEFAULTS_RUN) ??
        at(...DEFAULTS_RUN),
    );
}

const keyOf = (keys: readonly (string | number)[]): string => keys.join(PATH_KEY_SEPARATOR);

/** The shell texts of one file, by its kind. */
function textsOf(path: string, text: string, reading: CommandIndexReading): PlacedCommandText[] {
  const folder = folderOf(path);
  if (isManifest(path)) {
    return manifestScripts(text, reading.readers).map(({ name, value }) => ({
      ...{ offset: value.content.start, text: value.value, folder, script: name },
    }));
  }
  if (isYamlCommandFile(path)) {
    const found = reading.ciCallers?.commandStrings(path, text);
    const folderAt = yamlFolders(found?.strings ?? []);
    return (found?.commands ?? []).map((value) => ({
      ...{ offset: value.content.start, text: value.value, folder: folderAt(value) },
    }));
  }
  const placed = (texts: { offset: number; text: string }[], at: string | undefined) =>
    texts.map((one) => ({ ...one, folder: at }));
  if (isMakefilePath(path)) {
    return placed(makefileRecipeTexts(text), folder);
  }
  if (JUSTFILE_NAMES.has(baseName(path))) {
    return placed(justfileRecipeTexts(text), folder);
  }
  if (DOCKERFILE_NAMES.has(baseName(path))) {
    return placed(dockerfileCommandTexts(text), undefined);
  }
  return [{ offset: 0, text, folder: "" }];
}

/** Reads the index (above) once every file that may hold commands is read. */
async function readIndex(reading: CommandIndexReading): Promise<ProjectCommandIndex> {
  const { context } = reading;
  const paths = [...context.project].filter(holdsCommands);
  const pending = paths.filter((path) => isPending(path, context));
  if (pending.length > 0) {
    await readRound({ pending, unknown: [], folders: [] }, context);
  }
  const manifests = new Map<string, ReadonlyMap<string, string>>();
  const commands: ProjectCommand[] = [];
  for (const path of paths) {
    const text = context.texts.get(path) ?? "";
    if (isManifest(path)) {
      const scripts = manifestScripts(text, reading.readers);
      manifests.set(path, new Map(scripts.map(({ name, value }) => [name, value.value])));
    }
    commands.push(...fileCommands(path, text, textsOf(path, text, reading)));
  }
  const names = new Map([...manifests].map(([path, scripts]) => [path, new Set(scripts.keys())]));
  const setsMakeFlags = memoizedByPath((path) => MAKE_FLAGS_RE.test(context.texts.get(path) ?? ""));
  return { commands, calls: new ScriptCallIndex(commands, names), manifests, setsMakeFlags };
}

/** A test of a file, run once per path: each make call of a file asks it again. */
function memoizedByPath(test: (path: string) => boolean): (path: string) => boolean {
  const answers = new Map<string, boolean>();
  return (path) => {
    const known = answers.get(path) ?? test(path);
    answers.set(path, known);
    return known;
  };
}

/** The index of the project's commands, read on its first use and kept. */
export function lazyCommandIndex(reading: CommandIndexReading): () => Promise<ProjectCommandIndex> {
  let index: Promise<ProjectCommandIndex> | undefined;
  return () => {
    index ??= readIndex(reading);
    return index;
  };
}
