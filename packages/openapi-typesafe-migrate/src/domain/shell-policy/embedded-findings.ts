import type { Finding, Locate } from "../argument-findings.js";
import type { FileVariables, VariableProgramUse } from "../file-variables.js";
import { logicalLines } from "../line-continuations.js";
import type { ManualStep } from "../migration-findings.js";
import { type PathNode, PathTree } from "../shell-invocations/path-tree.js";
import { type FileCopy, SharedFileRuns } from "../shell-invocations/shared-file-runs.js";
import type { EmbeddedScript, StubFlow } from "../source/embedded-script.js";
import {
  composeMaps,
  identityMap,
  type SourceMap,
  sourceOffset,
  sourceSpan,
} from "../source/source-map.js";
import type { Span } from "../source/span.js";
import type { WordSpan } from "../word-places.js";
import { heldPathFindings } from "./held-path-uses.js";
import { piecedFinding, placedWordSpan } from "./placed-word-spans.js";
import { scriptReading } from "./script-findings.js";
import type { ProgramFolders } from "./search-path.js";
import type { PriorShell, SourceSite } from "./shell-effects.js";
import { sourceNamedFinding } from "./step-words.js";

/**
 * The findings of the shell texts that the front-ends of ADR-048 find in other formats (just,
 * Dockerfile, CI YAML, Compose): each text goes through the same parser, InvocationFinder and
 * policy as a script file, and each finding is placed in the Source through the text's map, so
 * an edit changes the Source and a step names `Source.slice(span)`.
 */

/** An embedded script with what its file knows about it (script-findings.ts `ScriptContext`). */
export interface EmbeddedRead {
  readonly script: EmbeddedScript;
  readonly variables?: FileVariables;
  /** The variables the file's tool fills the script's holes with (script-findings.ts). */
  readonly filled?: FileVariables | undefined;
  /**
   * The variables of a file whose lookups need the place of a word in the Source (a make
   * reference is told from a shell `$(…)` only by how the Source writes it): given the map of
   * the text a shell reads, they look each word up where the Source writes it.
   */
  readonly variablesIn?: (map: SourceMap) => FileVariables;
  readonly appendedTo?: VariableProgramUse;
  /**
   * The file system that the script's shell shares with the other scripts that name it (the
   * RUNs of a Dockerfile stage, the steps of a CI job), in order; else only its own runs. A
   * name, or an object that stands for it by identity (the place of a CI job, config-tree.ts).
   */
  readonly fileSystem?: FileSystemKey;
  /**
   * The working directory of the script's shell (`WORKDIR`, `working-directory`), against which
   * its relative paths resolve; undefined when the front-end does not know it for certain.
   */
  readonly workingDirectory?: PathNode;
  /**
   * Whether a program reads a file key on its own as config: for a recipe, the files its
   * Makefile includes, which make reads as Makefile lines (makefile-scripts.ts).
   */
  readonly isReadAsConfig?: (key: string) => boolean;
  /**
   * Whether cmd.exe or PowerShell runs the script (script-text.ts `ScriptText.isWindowsShell`):
   * the front-end sets it where it knows the shell, as a CI step's `shell` or runner does.
   */
  readonly isWindowsShell?: boolean;
  /** What the earlier texts of the script's shell leave at its start (job-shells.ts). */
  readonly prior?: PriorShell;
  /** The project's files the shell may run for the generator's name (search-path.ts). */
  readonly programs?: ProgramFolders | undefined;
  /** The project files the script may source, and where it runs (CI commands: the root). */
  readonly sourced?: SourceSite | undefined;
  /** The variable whose value the script is (held-path-uses.ts). */
  readonly holds?: string | undefined;
  /** Whether the script's output is a value that may run (data-flow.ts `InvocationReads`). */
  readonly isOutputValue?: boolean;
}

/** A copy of files from the file system named `from` into the one named `to`. */
export interface FileSystemCopy extends FileCopy {
  readonly from: string;
  readonly to: string;
}

/** The file systems of a file's reads: the tree of their paths and the copies between them. */
export interface FileSystems {
  readonly paths: PathTree;
  readonly copies: readonly FileSystemCopy[];
  /**
   * The file systems whose shells may run in any order (the recipes of a justfile, which a
   * user calls as they like): a file that one writes may run in any other, before or after.
   */
  readonly inAnyOrder?: readonly string[];
}

/** A part of an embedded script that one shell reads: its text, holes and map to the Source. */
interface ShellRun {
  readonly source: string;
  readonly text: string;
  readonly holes: readonly Span[];
  readonly map: SourceMap;
  readonly seams: readonly number[];
  /** What text read elsewhere does to the data of this run (embedded-script.ts `StubFlow`). */
  readonly flows: readonly StubFlow[];
}

/** The runs of a script: the whole text, or each logical line in `line` mode. */
function shellRuns(source: string, script: EmbeddedScript): ShellRun[] {
  const holes = script.holes.map((hole) => hole.span);
  if (script.mode === "whole") {
    const { text, map, seams = [], flows = [] } = script;
    return [{ source, text, holes, map, seams, flows }];
  }
  const lines = logicalLines(script.text);
  const holesOf = inLines(lines, holes, (hole) => hole);
  const seamsOf = inLines(lines, script.seams ?? [], (seam) => ({ start: seam, end: seam }));
  const flowsOf = inLines(lines, script.flows ?? [], ({ at }) => ({ start: at, end: at }));
  return lines.map((line, index) => ({
    source,
    text: script.text.slice(line.start, line.end),
    holes: (holesOf[index] ?? []).map((hole) => ({
      start: hole.start - line.start,
      end: hole.end - line.start,
    })),
    map: composeMaps(script.map, identityMap(line)),
    seams: (seamsOf[index] ?? [])
      .filter((seam) => seam > line.start && seam < line.end)
      .map((seam) => seam - line.start),
    flows: (flowsOf[index] ?? []).map((flow) => ({ ...flow, at: flow.at - line.start })),
  }));
}

/**
 * The items of a text that each of its `lines` holds whole, by line: both are in order, so one
 * walk over them does it and the work stays linear in the lines and the items.
 */
function inLines<T>(lines: readonly Span[], items: readonly T[], spanOf: (item: T) => Span): T[][] {
  const found: T[][] = lines.map(() => []);
  let line = 0;
  for (const item of items) {
    const span = spanOf(item);
    while (line < lines.length && (lines[line] as Span).end < span.start) {
      line += 1;
    }
    const current = lines[line];
    if (current !== undefined && span.start >= current.start && span.end <= current.end) {
      found[line]?.push(item);
    }
  }
  return found;
}

/**
 * A rename whose word the outer format does not write in one piece (a JSON escape inside the
 * name): it has no single place to edit, so it is a step that names the word (ADR-048).
 */
function splitRename(finding: Finding, span: WordSpan): Finding {
  const { change } = finding;
  const location = change !== undefined && "location" in change ? change.location : "";
  if (change?.kind === "flag-renamed") {
    const manualStep: ManualStep = { kind: "split-flag", location, flag: change.from };
    // The span goes with a flag made of pieces only, so piecedFinding names each piece.
    return span.pieces === undefined
      ? { offset: span.start, manualStep }
      : { offset: span.start, manualStep, wordSpan: span };
  }
  const manualStep: ManualStep = { kind: "old-name-in-command", location, word: "" };
  return { offset: span.start, manualStep, wordSpan: span };
}

/** Whether the Source writes the text of a span of a run as it is, in one piece. */
function isWrittenAsIs(run: ShellRun, span: Span): boolean {
  const placed = sourceSpan(run.map, span);
  return (
    placed !== undefined &&
    run.source.slice(placed.start, placed.end) === run.text.slice(span.start, span.end)
  );
}

/**
 * A finding of a derived text, placed in the Source. An edit is made only where the Source
 * writes the replaced text as it is, in one piece; else it is a step.
 */
function placedFinding(finding: Finding, run: ShellRun): Finding {
  const { blockerSpan } = finding;
  const placed = placedWordFinding(finding, run);
  return blockerSpan === undefined
    ? placed
    : { ...placed, blockerSpan: placedWordSpan(run, blockerSpan) };
}

/** A finding of a run, its offset, edit and named word placed in the Source. */
function placedWordFinding(finding: Finding, run: ShellRun): Finding {
  const { edit, wordSpan } = finding;
  const { map } = run;
  const offset = sourceOffset(map, finding.offset);
  if (edit === undefined) {
    const placed = wordSpan === undefined ? undefined : placedWordSpan(run, wordSpan);
    return placed === undefined ? { ...finding, offset } : { ...finding, offset, wordSpan: placed };
  }
  const span = sourceSpan(map, edit);
  return span !== undefined && isWrittenAsIs(run, edit)
    ? { ...finding, offset, edit: { ...span, text: edit.text } }
    : splitRename(finding, placedWordSpan(run, edit));
}

/** The findings of one run of a script, placed and named in the Source, and its run files. */
function runReading(run: ShellRun, read: EmbeddedRead, locate: Locate, later: SharedFileRuns) {
  const at = (offset: number): string => locate(sourceOffset(run.map, offset));
  const {
    script: _script,
    fileSystem: _fileSystem,
    workingDirectory,
    variablesIn,
    ...known
  } = read;
  const isRunLater = (key: string): boolean => later.runs(key, workingDirectory);
  const variables = variablesIn?.(run.map) ?? known.variables;
  const context = {
    ...known,
    ...(variables === undefined ? {} : { variables }),
    holes: run.holes,
    isRunLater,
    flows: run.flows,
    isWrittenAsIs: (span: Span) => isWrittenAsIs(run, span),
  };
  const { findings, runFiles } = scriptReading(run.text, at, context);
  const placed = findings.map((finding) =>
    piecedFinding(sourceNamedFinding(placedFinding(finding, run), run.source), run.source, locate),
  );
  return { findings: placed, runFiles };
}

/** A file system that scripts share: by name, or by the identity of an object. */
export type FileSystemKey = string | object;

/** A run of an embedded script, what its file knows about it, and the file system it shares. */
interface ReadRun {
  readonly run: ShellRun;
  readonly read: EmbeddedRead;
  readonly fileSystem: FileSystemKey;
}

/** The runs of the embedded scripts of a file, in order. */
const readRuns = (source: string, reads: readonly EmbeddedRead[]): ReadRun[] =>
  reads.flatMap((read) =>
    shellRuns(source, read.script).map((run, index) => {
      // Only the first command of the text is appended to the value of a program.
      const { appendedTo: _appended, ...rest } = read;
      return { run, read: index === 0 ? read : rest, fileSystem: read.fileSystem ?? read };
    }),
  );

/**
 * Adds the files that the shells of the file systems in any order run, before any of them is
 * read for its findings, so each sees the files of all the others.
 */
function addRunsInAnyOrder(
  runs: readonly ReadRun[],
  files: FileSystems,
  runsOf: (fileSystem: FileSystemKey) => SharedFileRuns,
  locate: Locate,
): void {
  const isInAnyOrder = (fileSystem: FileSystemKey): boolean =>
    typeof fileSystem === "string" && (files.inAnyOrder ?? []).includes(fileSystem);
  for (const { run, read, fileSystem } of runs.filter((each) => isInAnyOrder(each.fileSystem))) {
    // The files a shell runs do not hang on what later shells run: no file runs later here.
    const { runFiles } = runReading(run, read, locate, new SharedFileRuns(files.paths));
    runsOf(fileSystem).add(runFiles, read.workingDirectory);
  }
}

/**
 * The findings of the embedded scripts of a file whose text is `source`. The shells of one file
 * system run in order, so a file that one writes may run in a later one (`RUN cat <<EOF >
 * gen.sh`, then `RUN sh gen.sh`): the runs are read from the last to the first, each with the
 * files that the later ones run. The texts stay apart; only those facts cross. The working
 * directories of the reads are nodes of `files.paths`, in which the files of every shell
 * resolve, and the file systems copy files of each other as `files.copies` say.
 */
export function embeddedFindings(
  source: string,
  reads: readonly EmbeddedRead[],
  locate: Locate,
  files: FileSystems = { paths: new PathTree(), copies: [] },
): Finding[] {
  const runs = readRuns(source, reads);
  const laterRuns = new Map<FileSystemKey, SharedFileRuns>();
  const runsOf = (fileSystem: FileSystemKey): SharedFileRuns => {
    const known = laterRuns.get(fileSystem) ?? new SharedFileRuns(files.paths);
    laterRuns.set(fileSystem, known);
    return known;
  };
  for (const { from, to, ...copy } of files.copies) {
    runsOf(from).link(copy, runsOf(to));
  }
  addRunsInAnyOrder(runs, files, runsOf, locate);
  const found: (readonly Finding[])[] = [];
  for (let at = runs.length - 1; at >= 0; at--) {
    const { run, read, fileSystem } = runs[at] as ReadRun;
    const later = runsOf(fileSystem);
    const reading = runReading(run, read, locate, later);
    later.add(reading.runFiles, read.workingDirectory);
    found[at] = reading.findings;
  }
  return heldPathFindings(found.flat(), source);
}
