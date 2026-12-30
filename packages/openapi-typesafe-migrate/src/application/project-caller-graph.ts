import { withAssignedFlags } from "../domain/call-graph/assigned-flags.js";
import { CallerGraph } from "../domain/call-graph/caller-graph.js";
import type { GraphCall } from "../domain/call-graph/graph-calls.js";
import { readJustCommandLine } from "../domain/call-graph/just-command-line.js";
import { ShellCalls } from "../domain/call-graph/shell-calls.js";
import { type OuterCalls, shellGraphSource } from "../domain/call-graph/shell-graph-source.js";
import type { ShellsOf } from "../domain/call-graph/site-calls.js";
import { type LineTarget, textLineCalls } from "../domain/call-graph/text-line-calls.js";
import type { JustSource } from "../domain/just-source.js";
import { namesOriginalPackage } from "../domain/package-names.js";
import { findInvocations } from "../domain/shell-invocations/invocation-finder.js";
import { readsPositional } from "../domain/shell-lexer/parameter-forms.js";
import { expandsWord } from "../domain/shell-policy/caller-arguments.js";
import type { ScriptCallerGraph, SourceSite } from "../domain/shell-policy/shell-effects.js";
import { sourcedNames } from "../domain/shell-policy/sourced-names.js";
import { lineLocator } from "../domain/text-lines.js";
import { documentCode, isDocumentFile } from "./document-code.js";
import { HostFiles } from "./host-files.js";
import { JustGraphCalls } from "./just-graph-calls.js";
import { ManifestGraphCalls, manifestEdge } from "./manifest-graph-calls.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import {
  commentMarkOf,
  HASH_COMMENT,
  holdsCommandLines,
  holdsRecipes,
  isShellScriptPath,
  MANIFEST_FILE,
} from "./project-file-names.js";
import { calleesIn, type IsRenamed, noCallees, type ReachedCallees } from "./reached-callees.js";
import { lastSegment, type SegmentIndex, segmentIndex } from "./segment-index.js";
import { readingFile } from "./tool-bugs.js";

/**
 * The project's call graph of shell scripts (docs/architecture/migrate-call-graph.md, stage 1):
 * the shell front-end reads each shell file of the project once, and the files that name a
 * script or a function of it give the calls into it: a shell file by its commands, with the
 * body each is written in, so its forwards are followed to its own callers; any other file
 * (a manifest, a CI file, a Jenkinsfile) line by line (text-line-calls.ts). Only a script that
 * names the generator and reads a parameter needs it, or a package.json script that names the
 * generator, so the project is read only then, once.
 */

/** What the calls are read from: the project's files and their texts. */
export interface RunCallerFiles {
  readonly project: ReadonlySet<string>;
  readonly texts: ReadonlyMap<string, string>;
  /** Reads the texts of the paths not read yet. */
  readonly read: (paths: readonly string[]) => Promise<void>;
  /** The commands of the project, which run its package.json scripts. */
  readonly commandIndex?: (() => Promise<ProjectCommandIndex>) | undefined;
}

/**
 * Whether a file is a manifest, whose scripts the manifest front-end reads as bodies
 * (manifest-graph-calls.ts): its other lines are read as text.
 */
const isManifest = (path: string): boolean => lastSegment(path) === MANIFEST_FILE;

const LOCATION_SEPARATOR = ":";

/** What the outer calls are read from. */
interface CallFiles {
  readonly index: SegmentIndex;
  readonly texts: ReadonlyMap<string, string>;
  readonly manifests: ManifestGraphCalls;
  readonly justfiles: JustGraphCalls;
  readonly callsOf: (path: string) => ShellCalls | undefined;
  /** The files of other languages, with the calls in their shell texts. */
  readonly hosts: HostFiles;
}

/** The line of a call, from its `path:line` location. */
const lineOfCall = ({ location }: GraphCall): number =>
  Number(location.slice(location.lastIndexOf(LOCATION_SEPARATOR) + 1));

/**
 * The calls of the target by the shell front-end: a shell file's, a manifest's scripts' or a
 * justfile's recipes'.
 */
function shellCalls(file: string, target: LineTarget, files: CallFiles): GraphCall[] {
  if (isManifest(file)) {
    return files.manifests.callsIn(file, target);
  }
  if (files.justfiles.has(file)) {
    return files.justfiles.callsIn(file, target);
  }
  const shell = files.callsOf(file);
  if (shell === undefined) {
    return [];
  }
  return target.kind === "segment"
    ? shell.callsOfSegment(target.segment)
    : shell.callsOf(target.name);
}

/** The code of each line of a document, by its number from 1 (document-code.ts). */
function codeOfLines(text: string): (line: number) => readonly string[] {
  const code = documentCode(text.split("\n"));
  return (line) => code[line - 1] ?? [];
}

/** The calls of the target in one file: its commands and shell texts, then its other lines. */
function fileCalls(file: string, target: LineTarget, files: CallFiles): GraphCall[] {
  const text = files.texts.get(file) ?? "";
  const hosted = files.hosts.callsIn(file, text).callsOf(target);
  const commands = [...shellCalls(file, target, files), ...hosted];
  const reading = {
    path: file,
    hasWordLists: !isManifest(file),
    readLines: new Set(commands.map(lineOfCall)),
    codeOfLine: isDocumentFile(file) ? codeOfLines(text) : undefined,
    isShown: files.callsOf(file) === undefined && !holdsCommandLines(file),
    commentMark: files.callsOf(file) !== undefined ? HASH_COMMENT : commentMarkOf(file),
  };
  const lines = readingFile(file, () => textLineCalls(text, target, reading));
  return [...commands, ...lines].map((call) =>
    call.isShown === true ? call : withAssignedFlags(call, text),
  );
}

/** The calls that run the script at `path`: of other files, and its own of itself. */
function runsOf(path: string, files: CallFiles): GraphCall[] {
  const segment = lastSegment(path);
  const target: LineTarget = { kind: "segment", segment };
  const own = files.callsOf(path)?.ownRunsOf(segment) ?? [];
  const outer = files.index
    .namingFiles(segment)
    .filter((file) => file !== path)
    .flatMap((file) => {
      const calls = fileCalls(file, target, files);
      if (!isManifest(file)) {
        return calls;
      }
      const edge = manifestEdge(file, files.texts.get(file) ?? "", path);
      return calls.map((call) => ({ ...call, edge: call.edge ?? edge }));
    });
  return [...outer, ...own];
}

/** The calls of other files, which source the file at `path`, of its function `name`. */
function namesOf(path: string, name: string, files: CallFiles): GraphCall[] {
  const target: LineTarget = { kind: "name", name };
  return files.index
    .namingFiles(lastSegment(path))
    .filter((file) => file !== path)
    .flatMap((file) => fileCalls(file, target, files));
}

/** The shell texts of the project, and where each runs. */
interface ShellTexts {
  readonly texts: ReadonlyMap<string, string>;
  readonly isShellText: (path: string) => boolean;
  /** The files a script may source, from the folders it runs in. */
  readonly siteOf: (path: string) => SourceSite;
}

/** The shell calls of each shell text of the project, read once. */
function shellCallsOf({ texts, isShellText, siteOf }: ShellTexts) {
  const known = new Map<string, ShellCalls | undefined>();
  return (path: string): ShellCalls | undefined => {
    if (known.has(path)) {
      return known.get(path);
    }
    const text = texts.get(path);
    const calls =
      text === undefined || !isShellText(path)
        ? undefined
        : readingFile(path, () => {
            const lineOf = lineLocator(text);
            const locate = (offset: number) => `${path}:${lineOf(offset)}`;
            const found = findInvocations(text);
            const sourced = sourcedNames(found.invocations, () => siteOf(path));
            const place = { path, locate, offsetOf: (offset: number) => offset };
            const reading = { ...place, sourced, isEditable: true, isWholeFile: true };
            return new ShellCalls(found, reading);
          });
    known.set(path, calls);
    return calls;
  };
}

/** The calls of other files and of the manifests' scripts, each body's read once. */
function outerCalls(files: CallFiles): OuterCalls {
  const runs = new Map<string, GraphCall[]>();
  return {
    runsOf: (path) => {
      const known = runs.get(path) ?? runsOf(path, files);
      runs.set(path, known);
      return known;
    },
    namesOf: (path, name) => namesOf(path, name, files),
    scriptRunsOf: (manifest, name) => files.manifests.runsOf(manifest, name),
    namePatternsOf: (manifest, name) => files.manifests.patternsOf(manifest, name),
    recipeCallsOf: (body) => files.justfiles.callsOf(body),
    scriptEntryOf: (manifest, name) => files.manifests.entryOf(manifest, name),
  };
}

/** The call graph of the project with the calls of one text, where that text needs its callers. */
export interface ProjectCallerGraphs {
  /** For a shell script, by its path. */
  readonly ofFile: (path: string) => ScriptCallerGraph | undefined;
  /** For a script of a manifest, given its text as the migration reads it. */
  readonly ofScript: (
    manifest: string,
    name: string,
    text: string,
  ) => ScriptCallerGraph | undefined;
  /** The module text a justfile is read in, with the files its imports join. */
  readonly justSourceOf: (path: string) => JustSource | undefined;
  /** For a shell run of a justfile's recipe, given where it starts and its text. */
  readonly ofRecipe: (path: string, at: number, text: string) => ScriptCallerGraph | undefined;
  /** What the texts migrated so far asked: the callees whose words reach a renamed generator. */
  readonly calleesOf: (isRenamed: IsRenamed) => ReachedCallees;
}

const noGraphs = (project: ReadonlySet<string>): ProjectCallerGraphs => ({
  ofFile: () => undefined,
  ofScript: () => undefined,
  ofRecipe: () => undefined,
  calleesOf: () => noCallees(project),
  justSourceOf: () => undefined,
});

/** Whether a manifest or a justfile, as read, names the generator, which its scripts may run. */
const namesGenerator = (path: string, texts: ReadonlyMap<string, string>): boolean =>
  (isManifest(path) || holdsRecipes(path)) && namesOriginalPackage(texts.get(path) ?? "");

/**
 * Whether a call of a package.json script or a just recipe passes words that its own callers may
 * give.
 */
const passesCallerWords = ({ calls, commands }: ProjectCommandIndex): boolean =>
  [...calls.sites, ...calls.patternSites].some(({ passed }) => passed.some(expandsWord)) ||
  commands.some(
    ({ values }) => values.some(expandsWord) && readJustCommandLine(values) !== undefined,
  );

/** The texts of the project as the front-ends read them. */
interface ProjectTexts extends ShellTexts {
  readonly project: ReadonlySet<string>;
  readonly commands: ProjectCommandIndex | undefined;
}

/** The front-ends of the project: its shell files, its manifests and its justfiles. */
function frontEnds(files: ProjectTexts) {
  const { texts, project, commands } = files;
  const fileCallsOf = shellCallsOf(files);
  const justTexts = new Map(
    [...project].filter(holdsRecipes).map((path) => [path, texts.get(path) ?? ""] as const),
  );
  const shellsOf: ShellsOf = (path, script) => {
    if (justTexts.has(path)) {
      return justfiles.shellsIn(path);
    }
    if (script !== undefined) {
      return manifests.textsOf(path, script);
    }
    const calls = fileCallsOf(path);
    return calls === undefined ? [] : [calls];
  };
  const manifests = new ManifestGraphCalls(commands, shellsOf);
  const justfiles = new JustGraphCalls(justTexts, commands, shellsOf);
  const callsOf = (path: string) =>
    manifests.textAt(path) ?? justfiles.textAt(path) ?? fileCallsOf(path);
  return { manifests, justfiles, callsOf, fileCallsOf };
}

/** Whether a shell script names the generator and reads its parameters. */
const readsCallers = (text: string): boolean => readsPositional(text) && namesOriginalPackage(text);

/** The call graph of the project for the texts that need their callers (above). */
export async function projectCallerGraphs(
  scripts: readonly string[],
  files: RunCallerFiles,
  siteOf: (path: string) => SourceSite,
): Promise<ProjectCallerGraphs> {
  const { project, texts } = files;
  await files.read([...project].filter((path) => isManifest(path) || holdsRecipes(path)));
  const readers = new Set(scripts.filter((path) => readsCallers(texts.get(path) ?? "")));
  if (readers.size === 0 && ![...project].some((path) => namesGenerator(path, texts))) {
    return noGraphs(project);
  }
  const commands = await files.commandIndex?.();
  // The commands give every call of a manifest's script or a recipe; only a word that a call
  // takes from its own callers needs the files that name them.
  if (readers.size > 0 || (commands !== undefined && passesCallerWords(commands))) {
    await files.read([...project]);
  }
  const scriptSet = new Set(scripts);
  const isShellText = (path: string) => isShellScriptPath(path) || scriptSet.has(path);
  const read = frontEnds({ texts, project, commands, isShellText, siteOf });
  const { manifests, justfiles, callsOf, fileCallsOf } = read;
  const index = segmentIndex([...project], texts);
  const hosts = commands?.hosts ?? new HostFiles(undefined, project);
  const outer = outerCalls({ ...read, index, texts, hosts });
  const graph = new CallerGraph(shellGraphSource(callsOf, outer));
  const withCalls = (calls: ShellCalls | undefined) => calls && { graph, calls };
  return {
    ofFile: (path) => withCalls(readers.has(path) ? fileCallsOf(path) : undefined),
    ofScript: (manifest, name, text) =>
      withCalls(
        namesOriginalPackage(text) ? manifests.scriptCalls(manifest, name, text) : undefined,
      ),
    justSourceOf: (path) => justfiles.sourceOf(path),
    ofRecipe: (path, at, text) => withCalls(justfiles.runCalls(path, at, text)),
    calleesOf: calleesIn(graph, { ...read, texts }, commands, hosts),
  };
}
