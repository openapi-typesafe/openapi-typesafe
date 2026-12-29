import { bunScriptText, changedCommands, mayRunBun } from "../domain/bun-scripts.js";
import type { DocumentString } from "../domain/config-documents.js";
import { HEAD_KEYS } from "../domain/config-tree.js";
import {
  type CommandText,
  dockerfileCommandTexts,
  execWordsLine,
  justfileRecipeTexts,
  makefileRecipeTexts,
} from "../domain/file-command-texts.js";
import { folderFrom } from "../domain/github-env-scripts.js";
import { appendAll } from "../domain/list-append.js";
import { ScriptCallIndex } from "../domain/package-script-sites.js";
import {
  fileCommands,
  type PlacedCommandText,
  type ProjectCommand,
} from "../domain/project-commands.js";
import {
  runFolders,
  sourcedCandidates,
  sourcedPathWords,
} from "../domain/shell-policy/source-paths.js";
import { type TextRunFile, textRunFiles } from "../domain/text-run-files.js";
import type { ManifestNames } from "../domain/workspace-packages.js";
import { isPending, type ReadContext, readRound } from "./makefile-read-context.js";
import {
  manifestDocument,
  manifestScripts,
  readManifest,
  type ScriptText,
} from "./manifest-scripts.js";
import type { DocumentReaders } from "./ports.js";
import {
  baseName,
  holdsRecipes,
  isCiConfigFile,
  isDockerfileName,
  isMakefilePath,
  isShellScriptPath,
  MANIFEST_FILE,
  TASKFILE_NAMES,
} from "./project-file-names.js";
import { readingFile } from "./tool-bugs.js";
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
  /** The scripts of each manifest, by name, with their commands and lines. */
  readonly manifests: ReadonlyMap<string, ReadonlyMap<string, ScriptText>>;
  /** Whether bun may run the scripts (bun-scripts.ts). */
  readonly isBunRun: boolean;
  readonly setsMakeFlags: (path: string) => boolean;
  /** The files the shell texts run as shell scripts (text-run-files.ts). */
  readonly runFiles: readonly TextRunFile[];
}

/** What the index reads files with. */
export interface CommandIndexReading {
  readonly context: ReadContext;
  readonly readers: DocumentReaders;
  readonly ciCallers?: CiCallers | undefined;
}

const PATH_SEPARATOR = "/";
const PATH_KEY_SEPARATOR = "\u0000";
const WORKING_DIRECTORY = "working-directory";
const JOB_PATH_LENGTH = 2;
const DEFAULTS_RUN = ["defaults", "run", WORKING_DIRECTORY];
const MAKE_FLAGS_RE = /\b(?:GNU)?MAKEFLAGS\b|\bMFLAGS\b/;

const folderOf = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf(PATH_SEPARATOR), 0));

const isManifest = (path: string): boolean => baseName(path) === MANIFEST_FILE;
const isTaskfile = (path: string): boolean => TASKFILE_NAMES.has(baseName(path));
const isYamlCommandFile = (path: string): boolean =>
  isCiConfigFile(path) || isComposeFile(path) || isTaskfile(path);

/** Whether a project file may hold commands the index reads. */
const holdsCommands = (path: string): boolean =>
  isYamlCommandFile(path) ||
  isManifest(path) ||
  isShellScriptPath(path) ||
  isMakefilePath(path) ||
  holdsRecipes(path) ||
  isDockerfileName(baseName(path));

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

/**
 * The command strings of a Compose file, the items of one exec-form list together (ADR-048,
 * nineteenth review): `command: ["make", "gen", "V0=x"]` runs one command of those words, not a
 * command per item. A string that is no list item is a command of its own.
 */
function execFormGroups(commands: readonly DocumentString[]) {
  const groups = new Map<object, { items: DocumentString[]; isList: boolean }>();
  for (const one of commands) {
    const list = typeof one.place.key === "number" ? one.place.parent : undefined;
    const key: object = list ?? one;
    const group = groups.get(key) ?? { items: [], isList: list !== undefined };
    groups.set(key, group);
    group.items.push(one);
  }
  return [...groups.values()];
}

/**
 * The shell texts of a CI, Compose or Task file: its command strings, each in the folder its
 * step or job names; a Taskfile's in its own folder, where task runs them.
 */
function yamlTexts(path: string, text: string, reading: CommandIndexReading): PlacedCommandText[] {
  const found = reading.ciCallers?.commandStrings(path, text);
  const named = yamlFolders(found?.strings ?? []);
  const folderAt = isTaskfile(path) ? () => folderOf(path) : named;
  const commands = found?.commands ?? [];
  const groups = isComposeFile(path)
    ? execFormGroups(commands)
    : commands.map((one) => ({ items: [one], isList: false }));
  return groups.flatMap(({ items, isList }) => {
    const [first] = items;
    const words = items.map((one) => one.value);
    const line = isList ? execWordsLine(words) : first?.value;
    return first === undefined || line === undefined
      ? []
      : [{ offset: first.content.start, text: line, folder: folderAt(first) }];
  });
}

/** The shell texts of one file, by its kind. */
function textsOf(path: string, text: string, reading: CommandIndexReading): PlacedCommandText[] {
  const folder = folderOf(path);
  if (isManifest(path)) {
    return manifestScripts(manifestDocument(text, reading.readers)).map(({ name, value }) => ({
      ...{ offset: value.content.start, text: value.value, folder, script: name },
    }));
  }
  if (isYamlCommandFile(path)) {
    return yamlTexts(path, text, reading);
  }
  const placed = (texts: readonly CommandText[], at: string | undefined) =>
    texts.map((one) => ({ ...one, folder: at }));
  if (isMakefilePath(path)) {
    return placed(makefileRecipeTexts(text), folder);
  }
  if (holdsRecipes(path)) {
    return placed(justfileRecipeTexts(text), folder);
  }
  if (isDockerfileName(baseName(path))) {
    return placed(dockerfileCommandTexts(text), undefined);
  }
  return [{ offset: 0, text, folder: "" }];
}

/** The folders that hold the project's files, however deep, the top one ("") too. */
function projectFolders(project: Iterable<string>): ReadonlySet<string> {
  const folders = new Set<string>([""]);
  for (const path of project) {
    for (let folder = folderOf(path); folder !== "" && !folders.has(folder); ) {
      folders.add(folder);
      folder = folderOf(folder);
    }
  }
  return folders;
}

/**
 * The folders the commands that hold each word run in, where a `cd` moved them (`cd ci && bash
 * cmds.txt`), so a file a command runs is found from its own folder. One pass over the words.
 */
function wordFolders(commands: readonly ProjectCommand[]): (word: string) => readonly string[] {
  const folders = new Map<string, Set<string>>();
  for (const { folder, values } of commands.filter((command) => command.folder !== undefined)) {
    for (const value of values) {
      const known = folders.get(value) ?? new Set<string>();
      known.add(folder as string);
      folders.set(value, known);
    }
  }
  return (word) => [...(folders.get(word) ?? [])];
}

/** The commands of the manifests' scripts that bun changes before it runs them. */
function bunCommands(manifests: Iterable<string>, reading: CommandIndexReading): ProjectCommand[] {
  return [...manifests].flatMap((path) => {
    const text = reading.context.texts.get(path) ?? "";
    return textsOf(path, text, reading).flatMap((written) => {
      const run = bunScriptText(written.text);
      const commandsOf = (one: string) =>
        fileCommands({ path, text, texts: [{ ...written, text: one }] }, () => true);
      return run === undefined ? [] : changedCommands(commandsOf(written.text), commandsOf(run));
    });
  });
}

/** Reads the index (above) once every file that may hold commands is read. */
async function readIndex(reading: CommandIndexReading): Promise<ProjectCommandIndex> {
  const { context } = reading;
  const paths = [...context.project].filter(holdsCommands);
  const pending = paths.filter((path) => isPending(path, context));
  if (pending.length > 0) {
    await readRound({ pending, unknown: [], folders: [] }, context);
  }
  const manifests = new Map<string, ReadonlyMap<string, ScriptText>>();
  const names = new Map<string, ManifestNames>();
  const commands: ProjectCommand[] = [];
  const runFiles: TextRunFile[] = [];
  const folders = projectFolders(context.project);
  for (const path of paths) {
    const text = context.texts.get(path) ?? "";
    readingFile(path, () => {
      if (isManifest(path)) {
        const { scripts, names: own } = readManifest(text, reading.readers);
        manifests.set(path, scripts);
        names.set(path, own);
      }
      const texts = textsOf(path, text, reading);
      const own = fileCommands({ path, text, texts }, (folder) => folders.has(folder));
      appendAll(commands, own);
      appendAll(runFiles, textRunFiles(path, texts, wordFolders(own)));
    });
  }
  const isBunRun = mayRunBun(context.project, commands);
  if (isBunRun) {
    appendAll(commands, bunCommands(manifests.keys(), reading));
  }
  const setsMakeFlags = memoizedByPath((path) => namesMakeFlags(path, context));
  const calls = new ScriptCallIndex(commands, names);
  return { commands, calls, manifests, isBunRun, setsMakeFlags, runFiles };
}

/** The project files a shell script sources, as far as their paths are plain. */
function sourcedFiles(path: string, context: ReadContext): string[] {
  const text = context.texts.get(path) ?? "";
  const from = { folders: runFolders(path) };
  return readingFile(path, () =>
    sourcedPathWords(text)
      .flatMap((word) => sourcedCandidates(word, from) ?? [])
      .filter((one) => context.texts.has(one)),
  );
}

/**
 * Whether a file names MAKEFLAGS, or a shell script sources a file that does, however deep
 * (ADR-048, nineteenth review): `. ./env.sh` with `export MAKEFLAGS=V0=x` reaches its make calls.
 */
function namesMakeFlags(path: string, context: ReadContext): boolean {
  const seen = new Set([path]);
  const stack = [path];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    if (MAKE_FLAGS_RE.test(context.texts.get(next) ?? "")) {
      return true;
    }
    const sourced = isShellScriptPath(path) ? sourcedFiles(next, context) : [];
    for (const one of sourced.filter((file) => !seen.has(file))) {
      seen.add(one);
      stack.push(one);
    }
  }
  return false;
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
