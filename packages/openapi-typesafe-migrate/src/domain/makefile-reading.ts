import type { AppendedValue, Finding, Locate } from "./argument-findings.js";
import type { FileVariables } from "./file-variables.js";
import { blanked } from "./make-assignments.js";
import { makeCallGroups } from "./make-call-groups.js";
import { type CalledMakefiles, makeCallAppends } from "./make-calls.js";
import { ChainPrograms } from "./make-chain-programs.js";
import { calledState } from "./make-chains.js";
import { setsEnvironmentOverrides } from "./make-command-line-overrides.js";
import { type CrossReads, crossReads, readFindings } from "./make-cross-reads.js";
import { deepPasteFindings } from "./make-deep-pastes.js";
import { type FunctionCall, functionCommands } from "./make-expansions.js";
import { allLines, makeFile } from "./make-file-lines.js";
import type { MakefileSource } from "./make-includes.js";
import type { MakeAssignment } from "./make-lines.js";
import { placedIn } from "./make-placed-findings.js";
import { type MakeReading, valueReach } from "./make-programs.js";
import { itemsByRead, type ReadItems } from "./make-read-items.js";
import { scriptReads } from "./make-script-reads.js";
import type { CommandContext } from "./make-scripts/command-reads.js";
import { expansionLevels, type MakeEvaluation } from "./make-scripts/evaluated-text.js";
import { makefileCommands } from "./make-scripts/make-commands.js";
import { type MakeText, makeText } from "./make-scripts/make-text.js";
import { type UnpastedReference, valuePaster } from "./make-scripts/paste-choices.js";
import { scriptCommands } from "./make-scripts/recipe-places.js";
import { uncertainFindings } from "./make-scripts/uncertain-scripts.js";
import type { SourceRead } from "./make-source-reads.js";
import { lazyTextIndex, type MakeTextIndex } from "./make-text-index.js";
import { oldNameCalls, type UnreadCall, unreadCallFindings } from "./make-unread-calls.js";
import { useReadings } from "./make-use-words.js";
import { fragmentValueSteps, makeValueGroups } from "./make-value-readers.js";
import { makeValues, replacesCommandLine } from "./make-values.js";
import {
  assignmentReadings,
  exportedProgram,
  type MakeWordVariables,
  makefileVariables,
  makeWordVariables,
} from "./make-variables.js";
import { makeScriptFindings } from "./make-variant-findings.js";
import type { FileFindings } from "./makefile-reads.js";
import type { EmbeddedRead } from "./shell-policy/embedded-findings.js";
import type { ProgramFolders } from "./shell-policy/search-path.js";
import { commandStart, type ShellCommand } from "./shell-word-parts.js";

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

const isInValue = (command: ShellCommand, { valueStart, valueEnd }: MakeAssignment): boolean =>
  valueStart <= commandStart(command) && commandStart(command) < valueEnd;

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
  const ordered = assignments.map((assignment, index) => ({ assignment, index }));
  const open: (typeof ordered)[number][] = [];
  let next = 0;
  for (const command of [...commands].sort(
    (left, right) => commandStart(left) - commandStart(right),
  )) {
    for (let entry = ordered[next]; entry !== undefined; entry = ordered[next]) {
      if (entry.assignment.valueStart > commandStart(command)) {
        break;
      }
      open.push(entry);
      next += 1;
    }
    for (let top = open.at(-1); top !== undefined; top = open.at(-1)) {
      if (isInValue(command, top.assignment)) {
        break;
      }
      open.pop();
    }
    pieces.get(open.at(-1)?.index ?? -1)?.push(command);
  }
  return pieces;
}

/** The words of each assignment's value, also those of its make functions, in order. */
const assignmentWords = (
  pieces: ReadonlyMap<number, readonly ShellCommand[]>,
): Map<number, ShellCommand> =>
  new Map(
    [...pieces].map(([index, commands]) => [
      index,
      commands.flat().sort((left, right) => left.start - right.start),
    ]),
  );

/** The names callers set on make's command line, or that they may set any name. */
interface CommandLineCall {
  readonly names: ReadonlySet<string>;
  readonly isAny: boolean;
}

/** How make reads a Makefile: its assignments, their values and its rules, and its commands. */
interface ReadMakefile extends MakeReading {
  readonly commands: readonly ShellCommand[];
  readonly functions: readonly ShellCommand[];
  readonly plain: string;
  readonly evaluatedCalls: readonly FunctionCall[];
  /** The texts that eval reads as Makefile lines, and where make expands text before it. */
  readonly evaluation: MakeEvaluation;
}

function makeReading(source: MakefileSource, called: CommandLineCall): ReadMakefile {
  const { text } = source;
  const { lines, plain, calls, expanded, evaluated } = allLines(source);
  const { assignments } = lines;
  const named = called.isAny
    ? new Set([...called.names, ...assignments.map(({ name }) => name)])
    : called.names;
  const commands = makefileCommands(text, lines, expansionLevels(expanded));
  const functions = functionCommands(plain);
  const pieces = assignmentPieces(commands, assignments);
  const words = assignmentWords(assignmentPieces([...commands, ...functions], assignments));
  const file = makeFile(lines, source.cycles);
  const values = makeValues(file, calledState(named));
  return {
    text,
    lines,
    assignments,
    reach: valueReach(assignments),
    pieces,
    words,
    values,
    targets: file.targets,
    programs: new ChainPrograms(),
    lookups: new Map(),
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
  const partSet = new Set(parts);
  const partAssignments = reading.assignments.filter((_, index) => partSet.has(index));
  const isInPart = (command: ShellCommand): boolean =>
    partAssignments.some((assignment) => isInValue(command, assignment));
  return [
    ...reading.commands.filter((command) => !inValues.has(command)),
    ...reading.functions.filter((command) => !isInPart(command)),
  ];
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
  /** The references not pasted for their size (pasted-values.ts), by their joined offset. */
  readonly unpasted: readonly UnpastedReference[];
  /** The project's files a recipe's shell may run for the generator's name (search-path.ts). */
  readonly programs?: ProgramFolders | undefined;
  /** The findings whose edit is in another read than their command, read once (below). */
  readonly crossReads: () => CrossReads;
  /** What the groups of every read read from the joined text, read once (make-text-index.ts). */
  readonly textIndex: () => MakeTextIndex;
}

/** The Makefile at the project path `file`, read from its `source` (make-includes.ts). */
export function joinedMakefile(
  source: MakefileSource,
  file: string,
  called: CalledMakefiles,
): JoinedMakefile {
  const names = called.commandLineNames(file);
  // `MAKEFLAGS += -e` in the file lets the environment win over every assignment of it.
  const isAny = called.isAnyOnCommandLine?.(file) === true || setsEnvironmentOverrides(source.text);
  const reading = makeReading(source, { names, isAny });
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
  const make = makeText(source.text);
  const paster = valuePaster(make, words, useReadings(reading, words));
  const reads = scriptReads({ reading, source, file }, paster);
  const inValues = new Set([...reading.pieces.values()].flat());
  const recipeCommands = scriptCommands(reads.recipes, reading.commands, inValues);
  return withCrossReads(
    {
      ...{ reading, source, ...items, variables, itemsOf, recipeCommands },
      ...{ make, words, context: reads.context, ...reads.byRead, unpasted: reads.unpasted },
      programs: called.programs,
    },
    file,
    called,
  );
}

/** A joined Makefile whose cross reads and text index are read once, when first asked. */
function withCrossReads(
  core: Omit<JoinedMakefile, "crossReads" | "textIndex">,
  file: string,
  called: CalledMakefiles,
): JoinedMakefile {
  let cross: CrossReads | undefined;
  const joined: JoinedMakefile = {
    ...core,
    crossReads: () => {
      cross ??= crossReads(joined, file, called);
      return cross;
    },
    textIndex: lazyTextIndex(core.source.text),
  };
  return joined;
}

/** One read of the migrated file in a joined Makefile: where its text is, and its path. */
export interface FilePlace {
  readonly read: SourceRead;
  readonly file: string;
  readonly lineOf: (offset: number) => number;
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
  const { id } = place.read;
  const { text } = joined.source;
  const isHere = ({ edit }: Finding): boolean =>
    edit === undefined || (joined.source.readAt(edit.start) ?? id) === id;
  const cross = joined.crossReads();
  const uncertain = makeScriptFindings(text, joined.uncertainOf(id), locate);
  const unpasted = joined.unpasted.filter(({ offset }) => joined.source.readAt(offset) === id);
  const own = readFindings(joined, id, locate).filter(isHere);
  const isRead = (offset: number) => (joined.source.readAt(offset) ?? id) === id;
  const read = { text, index: joined.textIndex(), locate, isHere: isRead };
  const calls = makeCallGroups(deepPasteFindings(own, unpasted, { text, locate }), read);
  const grouped = makeValueGroups(calls, read);
  const isAlone = id === joined.source.own.id && joined.source.readIds.length === 1;
  const findings = [
    ...(isAlone ? fragmentValueSteps(grouped, { ...read, path: place.file }) : grouped),
    // The cross reads name each finding by its file and line already (make-cross-reads.ts).
    ...(cross.byRead.get(id) ?? []),
    ...(id === joined.source.own.id ? cross.unlisted : []),
    ...uncertainFindings(uncertain, { text, locate, uncertain: joined.reading.lines.uncertain }),
    ...unreadCallFindings(joined.itemsOf(id).unreadCalls, locate),
  ];
  return { findings: findings.map((found) => placedIn(found, place.read.offsetIn)) };
}
