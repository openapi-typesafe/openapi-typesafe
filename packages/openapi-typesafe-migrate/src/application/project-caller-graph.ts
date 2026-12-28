import { CallerGraph } from "../domain/call-graph/caller-graph.js";
import type { GraphCall } from "../domain/call-graph/graph-calls.js";
import { ShellCalls } from "../domain/call-graph/shell-calls.js";
import { type OuterCalls, shellGraphSource } from "../domain/call-graph/shell-graph-source.js";
import {
  type LineTarget,
  textLineCalls,
  withAssignedFlags,
} from "../domain/call-graph/text-line-calls.js";
import type { OpenEdge } from "../domain/closed-set.js";
import { manifestBinPaths } from "../domain/manifest-bins.js";
import { namesOriginalPackage } from "../domain/package-names.js";
import { scriptCaller } from "../domain/package-script-sites.js";
import { findInvocations } from "../domain/shell-invocations/invocation-finder.js";
import { readsPositional } from "../domain/shell-lexer/parameter-forms.js";
import type { ScriptCallerGraph } from "../domain/shell-policy/shell-effects.js";
import { lineLocator } from "../domain/text-lines.js";
import { documentCode, isDocumentFile } from "./document-code.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import {
  commentMarkOf,
  HASH_COMMENT,
  isShellScriptPath,
  MANIFEST_FILE,
} from "./project-file-names.js";
import { lastSegment, type SegmentIndex, segmentIndex } from "./segment-index.js";
import { readingFile } from "./tool-bugs.js";

/**
 * The project's call graph of shell scripts (docs/architecture/migrate-call-graph.md, stage 1):
 * the shell front-end reads each shell file of the project once, and the files that name a
 * script or a function of it give the calls into it: a shell file by its commands, with the
 * body each is written in, so its forwards are followed to its own callers; any other file
 * (a manifest, a CI file, a Jenkinsfile) line by line (text-line-calls.ts). Only a script that
 * names the generator and reads a parameter needs it, so the project is read only then, once.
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
 * Whether a file is a manifest, whose scripts a runner may give more words (`npm run a -- -it`,
 * `pnpm a -it`): the words of a script that runs the generator's script are not all it passes.
 */
const isManifest = (path: string): boolean => lastSegment(path) === MANIFEST_FILE;

/**
 * Why the calls of a manifest that names `script` may pass more than their words: the script is
 * a program of the package (`bin`), which its users run, or the manifest is no JSON the tool
 * reads; undefined where its scripts are all its runs.
 */
function manifestEdge(file: string, text: string, script: string): OpenEdge | undefined {
  const bins = manifestBinPaths(file, text);
  if (bins === undefined) {
    return "unread-site";
  }
  return bins.includes(script) ? "no-visible-caller" : undefined;
}

/** What the outer calls are read from. */
interface CallFiles {
  readonly index: SegmentIndex;
  readonly texts: ReadonlyMap<string, string>;
  readonly commands: ProjectCommandIndex | undefined;
  readonly callsOf: (path: string) => ShellCalls | undefined;
}

/**
 * The runs of the scripts of a manifest that run `segment` (`"a": "sh gen.sh"`): the package
 * manager appends their words to the script's command (package-script-sites.ts).
 */
function manifestScriptCalls(file: string, segment: string, files: CallFiles): GraphCall[] {
  const target: LineTarget = { kind: "segment", segment };
  const scripts = [...(files.commands?.manifests.get(file) ?? [])];
  return scripts
    .filter(([, text]) => textLineCalls(text, target, { path: file, hasWordLists: false }).length)
    .flatMap(([name]) => files.commands?.calls.callers(file, name) ?? [])
    .map((call) => {
      const { location, passed } = scriptCaller(call).site;
      return { from: undefined, path: file, at: 0, location, pieces: [], passed, isSure: false };
    })
    .map((call) => ({ ...call, isEditable: false }));
}

/** The code of each line of a document, by its number from 1 (document-code.ts). */
function codeOfLines(text: string): (line: number) => readonly string[] {
  const code = documentCode(text.split("\n"));
  return (line) => code[line - 1] ?? [];
}

/** The calls of the target in one file: its commands, then its other lines (above). */
function fileCalls(file: string, target: LineTarget, files: CallFiles): GraphCall[] {
  const text = files.texts.get(file) ?? "";
  const shell = files.callsOf(file);
  const commands =
    shell === undefined
      ? []
      : target.kind === "segment"
        ? shell.callsOfSegment(target.segment)
        : shell.callsOf(target.name);
  const lineOf = lineLocator(text);
  const readLines = new Set(commands.map(({ at }) => lineOf(at)));
  const reading = {
    path: file,
    hasWordLists: !isManifest(file),
    readLines,
    codeOfLine: isDocumentFile(file) ? codeOfLines(text) : undefined,
    commentMark: shell !== undefined ? HASH_COMMENT : commentMarkOf(file),
  };
  const lines = readingFile(file, () => textLineCalls(text, target, reading));
  return [...commands, ...lines].map((call) => withAssignedFlags(call, text));
}

/** The calls of other files that run the script at `path`. */
function runsOf(path: string, files: CallFiles): GraphCall[] {
  const segment = lastSegment(path);
  const target: LineTarget = { kind: "segment", segment };
  return files.index
    .namingFiles(segment)
    .filter((file) => file !== path)
    .flatMap((file) => {
      const calls = fileCalls(file, target, files);
      if (!isManifest(file)) {
        return calls;
      }
      const edge = manifestEdge(file, files.texts.get(file) ?? "", path);
      const opened = calls.map((call) => ({ ...call, edge: call.edge ?? edge }));
      return [...opened, ...manifestScriptCalls(file, segment, files)];
    });
}

/** The calls of other files, which source the file at `path`, of its function `name`. */
function namesOf(path: string, name: string, files: CallFiles): GraphCall[] {
  const target: LineTarget = { kind: "name", name };
  return files.index
    .namingFiles(lastSegment(path))
    .filter((file) => file !== path)
    .flatMap((file) => fileCalls(file, target, files));
}

/** The shell calls of each shell text of the project, read once. */
function shellCallsOf(texts: ReadonlyMap<string, string>, isShellText: (path: string) => boolean) {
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
            return new ShellCalls(found, { path, locate, isEditable: true, isWholeFile: true });
          });
    known.set(path, calls);
    return calls;
  };
}

/** The call graph of the project for each script that names the generator and reads a parameter. */
export async function projectCallerGraphs(
  scripts: readonly string[],
  files: RunCallerFiles,
): Promise<(path: string) => ScriptCallerGraph | undefined> {
  const isReader = (path: string) => {
    const text = files.texts.get(path) ?? "";
    return readsPositional(text) && namesOriginalPackage(text);
  };
  if (!scripts.some(isReader)) {
    return () => undefined;
  }
  await files.read([...files.project]);
  const index = segmentIndex([...files.project], files.texts);
  const scriptSet = new Set(scripts);
  const isShellText = (path: string) => isShellScriptPath(path) || scriptSet.has(path);
  const callsOf = shellCallsOf(files.texts, isShellText);
  const callFiles: CallFiles = {
    index,
    texts: files.texts,
    commands: await files.commandIndex?.(),
    callsOf,
  };
  const runs = new Map<string, GraphCall[]>();
  const outer: OuterCalls = {
    runsOf: (path) => {
      const known = runs.get(path) ?? runsOf(path, callFiles);
      runs.set(path, known);
      return known;
    },
    namesOf: (path, name) => namesOf(path, name, callFiles),
  };
  const graph = new CallerGraph(shellGraphSource(callsOf, outer));
  return (path) => {
    const calls = scriptSet.has(path) && isReader(path) ? callsOf(path) : undefined;
    return calls === undefined ? undefined : { graph, calls };
  };
}
