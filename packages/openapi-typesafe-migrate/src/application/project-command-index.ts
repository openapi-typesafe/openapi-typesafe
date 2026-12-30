import { bunScriptText, changedCommands, mayRunBun } from "../domain/bun-scripts.js";
import { folderOf } from "../domain/command-folders.js";
import {
  type CommandText,
  dockerfileCommandTexts,
  justfileRecipeTexts,
  makefileRecipeTexts,
} from "../domain/file-command-texts.js";
import { appendAll } from "../domain/list-append.js";
import { MANAGERS } from "../domain/manager-invocations.js";
import { ScriptCallIndex } from "../domain/package-script-sites.js";
import {
  fileCommands,
  type PlacedCommandText,
  type ProjectCommand,
  programName,
} from "../domain/project-commands.js";
import { expandsWord } from "../domain/shell-policy/caller-arguments.js";
import {
  runFolders,
  sourcedCandidates,
  sourcedPathWords,
} from "../domain/shell-policy/source-paths.js";
import { type TextRunFile, textRunFiles } from "../domain/text-run-files.js";
import type { ManifestNames } from "../domain/workspace-packages.js";
import { HostFiles, isHostFile, isProgramFile, mayRunCommands } from "./host-files.js";
import { isPending, type ReadContext, readRound } from "./makefile-read-context.js";
import {
  characterOffsets,
  manifestDocument,
  manifestScripts,
  readManifest,
  type ScriptText,
} from "./manifest-scripts.js";
import type { DocumentReaders } from "./ports.js";
import {
  baseName,
  holdsRecipes,
  isDockerfileName,
  isMakefilePath,
  isShellScriptPath,
  MANIFEST_FILE,
} from "./project-file-names.js";
import { readingFile } from "./tool-bugs.js";
import type { CiCallers } from "./yaml-callers-reach.js";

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
  /** The shell texts of the files of other languages (host-files.ts). */
  readonly hosts: HostFiles;
}

/** What the index reads files with. */
export interface CommandIndexReading {
  readonly context: ReadContext;
  readonly readers: DocumentReaders;
  readonly ciCallers?: CiCallers | undefined;
}

/** The same, with the reader of the files of other languages. */
interface IndexReading extends CommandIndexReading {
  readonly hosts: HostFiles;
}

const MAKE_FLAGS_RE = /\b(?:GNU)?MAKEFLAGS\b|\bMFLAGS\b/;

const isManifest = (path: string): boolean => baseName(path) === MANIFEST_FILE;

/** Whether a project file may hold commands the index reads. */
const holdsCommands = (path: string): boolean =>
  isHostFile(path) ||
  isShellScriptPath(path) ||
  isMakefilePath(path) ||
  holdsRecipes(path) ||
  isDockerfileName(baseName(path));

/** The texts of the scripts of a manifest. */
const scriptTexts = (path: string, text: string, readers: DocumentReaders): PlacedCommandText[] =>
  manifestScripts(manifestDocument(text, readers)).map(({ name, value }) => ({
    ...{ offset: value.content.start, text: value.value, folder: folderOf(path), script: name },
    offsetOf: characterOffsets(value, text),
  }));

/** The words of a manager's or just's call before the name of what it runs. */
const isBeforeName = (word: string): boolean => word.startsWith("-") || word === "run";

/**
 * Whether a command of a program writes what it calls. A program often gives the name or the
 * folder in a variable (`spawn("pnpm", args)`, `["make", "-C", root, "gen"]`), which would make
 * it a call of anything: such a command says nothing here, and the net reads the flags it writes.
 * So it is for make, whose names in a program are stage 4 of the call graph.
 */
function writesItsCallee({ values }: ProjectCommand): boolean {
  const open = values.findIndex(expandsWord);
  const [program = "", ...words] = values.slice(0, Math.max(open, 0));
  const isNamed = NAME_RUNNERS.has(program) && !words.every(isBeforeName);
  return !MAKE_PROGRAMS.has(programName(values)) && (open < 0 || isNamed);
}

const MAKE_PROGRAMS: ReadonlySet<string> = new Set(["make", "gmake"]);
const NAME_RUNNERS: ReadonlySet<string> = new Set([...MANAGERS, "just"]);

/** The shell texts that a file of another language runs; a shown one runs nothing. */
const hostTexts = (path: string, text: string, hosts: HostFiles): PlacedCommandText[] =>
  mayRunCommands(path, text) ? hosts.textsOf(path, text).filter((one) => !one.isShown) : [];

/** The shell texts of one file, by its kind. */
function textsOf(path: string, text: string, reading: IndexReading): PlacedCommandText[] {
  const folder = folderOf(path);
  if (isHostFile(path)) {
    const scripts = isManifest(path) ? scriptTexts(path, text, reading.readers) : [];
    return [...scripts, ...hostTexts(path, text, reading.hosts)];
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
  return [{ offset: 0, text, ...reading.hosts.startOf(path) }];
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
function bunCommands(manifests: Iterable<string>, reading: IndexReading): ProjectCommand[] {
  return [...manifests].flatMap((path) => {
    const text = reading.context.texts.get(path) ?? "";
    return scriptTexts(path, text, reading.readers).flatMap((written) => {
      const run = bunScriptText(written.text);
      // The words that bun puts in stand nowhere in the file: the written ones answer for a call.
      const offsetOf = () => written.offset;
      const commandsOf = (one: string) =>
        fileCommands({ path, text, texts: [{ ...written, text: one, offsetOf }] }, () => true);
      return run === undefined ? [] : changedCommands(commandsOf(written.text), commandsOf(run));
    });
  });
}

/** Reads the index (above) once every file that may hold commands is read. */
async function readIndex(files: CommandIndexReading): Promise<ProjectCommandIndex> {
  const { context } = files;
  const hosts = new HostFiles(files.ciCallers, context.project);
  const reading = { ...files, hosts };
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
      const read = fileCommands({ path, text, texts }, (folder) => folders.has(folder));
      const own = isProgramFile(path) ? read.filter(writesItsCallee) : read;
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
  return { commands, calls, manifests, isBunRun, setsMakeFlags, runFiles, hosts };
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
