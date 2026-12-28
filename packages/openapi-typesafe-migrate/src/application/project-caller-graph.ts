import { CallerGraph } from "../domain/call-graph/caller-graph.js";
import type { GraphCall } from "../domain/call-graph/graph-calls.js";
import { ShellCalls } from "../domain/call-graph/shell-calls.js";
import { type OuterCalls, shellGraphSource } from "../domain/call-graph/shell-graph-source.js";
import {
  type LineTarget,
  textLineCalls,
  withAssignedFlags,
} from "../domain/call-graph/text-line-calls.js";
import { namesOriginalPackage } from "../domain/package-names.js";
import { findInvocations } from "../domain/shell-invocations/invocation-finder.js";
import { readsPositional } from "../domain/shell-lexer/parameter-forms.js";
import type { ScriptCallerGraph } from "../domain/shell-policy/shell-effects.js";
import { lineLocator } from "../domain/text-lines.js";
import { documentCode, isDocumentFile } from "./document-code.js";
import { ManifestGraphCalls, manifestEdge } from "./manifest-graph-calls.js";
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
  readonly callsOf: (path: string) => ShellCalls | undefined;
}

/** The line of a call, from its `path:line` location. */
const lineOfCall = ({ location }: GraphCall): number =>
  Number(location.slice(location.lastIndexOf(LOCATION_SEPARATOR) + 1));

/** The calls of the target by the shell front-end: a shell file's, or a manifest's scripts'. */
function shellCalls(file: string, target: LineTarget, files: CallFiles): GraphCall[] {
  if (isManifest(file)) {
    return files.manifests.callsIn(file, target);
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

/** The calls of the target in one file: its commands, then its other lines (above). */
function fileCalls(file: string, target: LineTarget, files: CallFiles): GraphCall[] {
  const text = files.texts.get(file) ?? "";
  const commands = shellCalls(file, target, files);
  const reading = {
    path: file,
    hasWordLists: !isManifest(file),
    readLines: new Set(commands.map(lineOfCall)),
    codeOfLine: isDocumentFile(file) ? codeOfLines(text) : undefined,
    commentMark: files.callsOf(file) !== undefined ? HASH_COMMENT : commentMarkOf(file),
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
      return calls.map((call) => ({ ...call, edge: call.edge ?? edge }));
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
    scriptRunsOf: (manifest, name) => files.manifests.runsOf(manifest, name, files.callsOf),
    scriptEntryOf: (manifest, name) => files.manifests.entryOf(manifest, name),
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
  const scriptSet = new Set(scripts);
  const isShellText = (path: string) => isShellScriptPath(path) || scriptSet.has(path);
  const manifests = new ManifestGraphCalls(await files.commandIndex?.());
  const fileCallsOf = shellCallsOf(files.texts, isShellText);
  const callsOf = (path: string) => manifests.textAt(path) ?? fileCallsOf(path);
  const index = segmentIndex([...files.project], files.texts);
  const callFiles: CallFiles = { index, texts: files.texts, manifests, callsOf };
  const graph = new CallerGraph(shellGraphSource(callsOf, outerCalls(callFiles)));
  return (path) => {
    const calls = scriptSet.has(path) && isReader(path) ? fileCallsOf(path) : undefined;
    return calls === undefined ? undefined : { graph, calls };
  };
}
