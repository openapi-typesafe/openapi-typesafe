import type { AppendedValue, Finding, Locate } from "./argument-findings.js";
import type { FileVariables } from "./file-variables.js";
import { blanked } from "./make-assignments.js";
import { type CalledMakefiles, makeCallAppends } from "./make-calls.js";
import {
  type FunctionCall,
  functionArguments,
  functionCommands,
  oldNameCalls,
  SHELL_FUNCTION,
  type UnreadCall,
  unreadCallFindings,
} from "./make-expansions.js";
import { allLines, makeFile } from "./make-file-lines.js";
import { folderOf, type MakefileSource } from "./make-includes.js";
import type { MakeAssignment } from "./make-lines.js";
import { type MakeReading, valueReach } from "./make-programs.js";
import { itemsByRead, type ReadItems } from "./make-read-items.js";
import {
  appendedReads,
  type CommandContext,
  commandReads,
  shellCallReads,
} from "./make-scripts/command-reads.js";
import { expansionLevels, type MakeEvaluation } from "./make-scripts/evaluated-text.js";
import { includedNames } from "./make-scripts/included-config.js";
import { makefileCommands } from "./make-scripts/make-commands.js";
import { type MakeText, makeText } from "./make-scripts/make-text.js";
import { recipeReads } from "./make-scripts/makefile-scripts.js";
import { scriptCommands, scriptsByRead } from "./make-scripts/recipe-places.js";
import { uncertainFindings, uncertainReads } from "./make-scripts/uncertain-scripts.js";
import type { OffsetIn, SourceRead } from "./make-source-reads.js";
import { makeValues, replacesCommandLine } from "./make-values.js";
import {
  assignmentReadings,
  exportedProgram,
  type MakeWordVariables,
  makefileVariables,
  makeWordVariables,
} from "./make-variables.js";
import type { FileFindings } from "./makefile-reads.js";
import { type EmbeddedRead, embeddedFindings } from "./shell-policy/embedded-findings.js";
import type { ShellCommand } from "./shell-word-parts.js";
import type { Span } from "./source/span.js";
import type { TextEdit } from "./text-edits.js";
import type { WordSpan } from "./word-places.js";

/**
 * Makefiles. Make expands its variables before a recipe line reaches the shell, so a variable can
 * hold the generator command: `OAT := openapi-typescript`, then `$(OAT) a.yaml -it`. The lines
 * are read as make reads them (make-lines.ts), with the files the Makefile includes
 * (make-includes.ts) and the text `$(eval …)` reads (make-evaluations.ts). The value of an
 * assignment is read as a command and migrated where it is set, with the text that earlier
 * assignments of its value hold (make-values.ts); the flags after a reference to such a variable,
 * or to one set to it (`GEN := $(OAT)`), are migrated where it is used. The arguments of
 * `$(or …)`, `$(and …)` and `$(if …)` are command lines where they are written
 * (make-expansions.ts). Text that a recipe appends on a sub-make's command line
 * (`$(MAKE) -C api GEN+=-it`) is read as make passes it on (make-calls.ts). Recipes and the
 * values of assignments are shell text; comments and directives are make's own.
 */

const startOf = (command: ShellCommand): number => command[0]?.start ?? -1;

const isInValue = (command: ShellCommand, { valueStart, valueEnd }: MakeAssignment): boolean =>
  valueStart <= startOf(command) && startOf(command) < valueEnd;

const valueStartOf = (assignments: readonly MakeAssignment[], index: number): number =>
  assignments[index]?.valueStart ?? Number.POSITIVE_INFINITY;

/**
 * The commands that start in the value of each assignment, by its index, in order. A command in
 * evaluated text inside a value (`define RULE`, its `GEN := …`) is the inner assignment's.
 */
function assignmentPieces(
  commands: readonly ShellCommand[],
  assignments: readonly MakeAssignment[],
): Map<number, ShellCommand[]> {
  const pieces = new Map(assignments.map((_, index): [number, ShellCommand[]] => [index, []]));
  // One pass over both lists in the order of the text: `open` holds the values that start before
  // the command, the innermost last, so the value that holds it is the last one not ended yet.
  const open: number[] = [];
  let next = 0;
  for (const command of [...commands].sort((left, right) => startOf(left) - startOf(right))) {
    for (; next < assignments.length && valueStartOf(assignments, next) <= startOf(command); ) {
      open.push(next++);
    }
    while (
      open.length > 0 &&
      !isInValue(command, assignments[open.at(-1) ?? 0] as MakeAssignment)
    ) {
      open.pop();
    }
    pieces.get(open.at(-1) ?? -1)?.push(command);
  }
  return pieces;
}

/** The words of each assignment's value, also those of its make functions, in order. */
const assignmentWords = (
  pieces: ReadonlyMap<number, readonly ShellCommand[]>,
  functions: ReadonlyMap<number, readonly ShellCommand[]>,
): Map<number, ShellCommand> =>
  new Map(
    [...pieces].map(([index, commands]) => [
      index,
      [...commands, ...(functions.get(index) ?? [])]
        .flat()
        .sort((left, right) => left.start - right.start),
    ]),
  );

/** How make reads a Makefile: its assignments, their values and its rules, and its commands. */
interface ReadMakefile extends MakeReading {
  readonly commands: readonly ShellCommand[];
  readonly functions: readonly ShellCommand[];
  readonly plain: string;
  readonly evaluatedCalls: readonly FunctionCall[];
  /** The texts that eval reads as Makefile lines, and where make expands text before it. */
  readonly evaluation: MakeEvaluation;
}

function makeReading(source: MakefileSource): ReadMakefile {
  const { text } = source;
  const { lines, plain, calls, expanded, evaluated } = allLines(source);
  const { assignments } = lines;
  const commands = makefileCommands(text, lines, expansionLevels(expanded));
  const functions = functionCommands(plain);
  const pieces = assignmentPieces(commands, assignments);
  const words = assignmentWords(pieces, assignmentPieces(functions, assignments));
  const file = makeFile(lines, source.cycles);
  const values = makeValues(file);
  return {
    text,
    lines,
    assignments,
    reach: valueReach(assignments),
    pieces,
    words,
    values,
    targets: file.targets,
    commands,
    functions,
    plain,
    evaluatedCalls: calls,
    evaluation: { read: evaluated, expanded },
  };
}

/** The names that a Makefile sets by `override` in place of a sub-make's command-line value. */
export function commandLineReplacements(source: MakefileSource): Set<string> {
  const { lines } = allLines(source);
  const names = new Set(
    lines.assignments.filter(({ isOverride }) => isOverride).map(({ name }) => name),
  );
  const file = makeFile(lines, source.cycles);
  return new Set([...names].filter((name) => replacesCommandLine(file, name)));
}

/**
 * The commands read as they are written: recipes and other shell text, and the command lines in
 * make functions, except those in the value of an assignment read as a part of a longer value.
 */
function writtenCommands(reading: ReadMakefile, parts: readonly number[]): ShellCommand[] {
  const inValues = new Set([...reading.pieces.values()].flat());
  const partAssignments = parts.flatMap((index) => reading.assignments[index] ?? []);
  const isInPart = (command: ShellCommand): boolean =>
    partAssignments.some((assignment) => isInValue(command, assignment));
  return [
    ...reading.commands.filter((command) => !inValues.has(command)),
    ...reading.functions.filter((command) => !isInPart(command)),
  ];
}

/** A span of the joined text as a span of one read file, or undefined for another file. */
function placedSpan(span: Span, offsetIn: OffsetIn): Span | undefined {
  const start = offsetIn(span.start);
  const last = offsetIn(Math.max(span.start, span.end - 1));
  return start === undefined || last === undefined
    ? undefined
    : { start, end: span.end > span.start ? last + 1 : start };
}

/** An edit of the joined text as an edit of one read file, or undefined for another file. */
function placedEdit(edit: TextEdit, offsetIn: OffsetIn): TextEdit | undefined {
  const span = placedSpan(edit, offsetIn);
  return span === undefined ? undefined : { ...span, text: edit.text };
}

/** Where a step word of the joined text is written in one read file, or undefined. */
function placedWordSpan(wordSpan: WordSpan, offsetIn: OffsetIn): WordSpan | undefined {
  const span = placedSpan(wordSpan, offsetIn);
  const written = wordSpan.written?.map(offsetIn);
  if (span === undefined || written?.includes(undefined)) {
    return undefined;
  }
  return written === undefined ? span : { ...span, written: written as number[] };
}

/**
 * The calls of functions whose value the tool does not read, in one read file. The text of an
 * eval call is read as Makefile text, so the calls around it do not hide it.
 */
function unreadCalls(reading: ReadMakefile): UnreadCall[] {
  const text = blanked(
    reading.plain,
    reading.evaluatedCalls.map(({ call }) => call),
  );
  return oldNameCalls(text);
}

/** A Makefile read with the files it includes, and what make runs in all of them. */
export interface JoinedMakefile {
  readonly reading: ReadMakefile;
  readonly source: MakefileSource;
  readonly commands: readonly ShellCommand[];
  readonly appended: readonly AppendedValue[];
  readonly variables: FileVariables;
  /** The calls of functions whose value the tool does not read, which name an old package. */
  readonly unreadCalls: readonly UnreadCall[];
  /** The commands, appended values and unread calls that start in one read, by its number. */
  readonly itemsOf: (read: number) => ReadItems;
  /** The recipes that start in one read, by its number, as embedded scripts (ADR-048). */
  readonly scriptsOf: (read: number) => readonly EmbeddedRead[];
  /** The uncertain texts that start in one read, read as recipe lines: steps only. */
  readonly uncertainOf: (read: number) => readonly EmbeddedRead[];
  /**
   * The commands that the old reader finds in recipes, which the scripts of `scriptsOf` read
   * in their place. Commands in make functions and evaluated text on a recipe line are not.
   */
  readonly recipeCommands: ReadonlySet<ShellCommand>;
  /** The joined text with its make references as holes, for the reads of make text. */
  readonly make: MakeText;
  readonly words: MakeWordVariables;
  /** What the commands of make text that is no recipe are read with. */
  readonly context: CommandContext;
}

/** The Makefile at the project path `file`, read from its `source` (make-includes.ts). */
export function joinedMakefile(
  source: MakefileSource,
  file: string,
  called: CalledMakefiles,
): JoinedMakefile {
  const reading = makeReading(source);
  const readings = assignmentReadings(reading);
  const written = writtenCommands(reading, readings.parts);
  const exported = (name: string, offset: number) => exportedProgram(reading, name, offset);
  const calls = makeCallAppends(written, { text: source.text, file, called, exported });
  const items = {
    commands: [...written, ...readings.commands],
    appended: [...readings.appended, ...calls],
    unreadCalls: unreadCalls(reading),
  };
  const itemsOf = itemsByRead(items, source.readAt);
  const variables = makefileVariables(reading);
  const words = makeWordVariables(reading);
  const included = includedNames(source.requestedPaths, folderOf(file));
  const files = { evaluation: reading.evaluation, included };
  const scripts = recipeReads(source.text, reading.lines, words, files);
  const make = makeText(source.text);
  const shells = shellCallReads(make, functionArguments(reading.plain, SHELL_FUNCTION), words);
  const scriptsOf = scriptsByRead([...scripts, ...shells], source.readAt);
  const inValues = new Set([...reading.pieces.values()].flat());
  const recipeCommands = scriptCommands(scripts, reading.commands, inValues);
  const context = { words, levels: expansionLevels(reading.evaluation.expanded) };
  const uncertain = uncertainReads(source.text, reading.lines.uncertain, words, context.levels);
  const uncertainOf = scriptsByRead(uncertain, source.readAt);
  return {
    ...{ reading, source, ...items, variables, itemsOf, scriptsOf, recipeCommands },
    ...{ make, words, context, uncertainOf },
  };
}

/** One read of the migrated file in a joined Makefile: where its text is, and its path. */
export interface FilePlace {
  readonly read: SourceRead;
  readonly file: string;
  readonly lineOf: (offset: number) => number;
}

/** A finding of the joined text placed in one read of the migrated file. */
function placedIn(found: Finding, offsetIn: OffsetIn): Finding {
  const { edit, wordSpan, ...finding } = found;
  const placed = edit === undefined ? undefined : placedEdit(edit, offsetIn);
  const word = wordSpan === undefined ? undefined : placedWordSpan(wordSpan, offsetIn);
  const offset = offsetIn(finding.offset) ?? 0;
  return {
    ...finding,
    offset,
    ...(placed === undefined ? {} : { edit: placed }),
    ...(word === undefined ? {} : { wordSpan: word }),
  };
}

/** Where the findings of one read are named: its file and line. */
const placeLocator =
  ({ read, file, lineOf }: FilePlace): Locate =>
  (offset) =>
    `${file}:${lineOf(read.offsetIn(offset) ?? 0)}`;

/**
 * What a joined Makefile finds in one read of the migrated file: the findings of the commands
 * and appended values that start there, at the offsets of the file's own text. Recipes are
 * embedded scripts, read by the same InvocationFinder and policy as every front-end's.
 */
export function placeFindings(joined: JoinedMakefile, place: FilePlace): FileFindings {
  const locate = placeLocator(place);
  const own = joined.itemsOf(place.read.id);
  const commands = own.commands.filter((words) => !joined.recipeCommands.has(words));
  const reads = [
    ...joined.scriptsOf(place.read.id),
    ...commandReads(joined.make, commands, joined.context),
    ...appendedReads(joined.make, own.appended, joined.context),
  ];
  const { text } = joined.source;
  const uncertain = embeddedFindings(text, joined.uncertainOf(place.read.id), locate);
  const findings = [
    ...embeddedFindings(text, reads, locate),
    ...uncertainFindings(uncertain, { text, locate, uncertain: joined.reading.lines.uncertain }),
    ...unreadCallFindings(own.unreadCalls, locate),
  ];
  return {
    findings: findings.map((found) => placedIn(found, place.read.offsetIn)),
  };
}
