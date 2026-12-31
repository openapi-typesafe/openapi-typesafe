import { isOwnGeneratorCommand } from "./appended-assignments.js";
import type { AppendedValue } from "./argument-findings.js";
import type { FileVariables, VariableProgramUse, VariableReference } from "./file-variables.js";
import { isExported } from "./make-assignments.js";
import { callReferences, type TextsAt, valueSpansOf } from "./make-call-references.js";
import { chainsOpenReason, type MakeChain } from "./make-chains.js";
import { chainCommands } from "./make-command-expansion.js";
import { alternativesProgramOf, chainProgram } from "./make-program-walk.js";
import { isComputed, lookupAt, type MakeReading, referencedName } from "./make-programs.js";
import {
  type FirstWords,
  firstWordsBefore,
  firstWordsOf,
  supersededValues,
} from "./make-superseded-values.js";
import {
  chainRanges,
  gluedProgram,
  harmlessExpansion,
  KnownTexts,
  valueAlternatives,
} from "./make-value-ranges.js";
import { PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import type { ShellCommand, ShellWord } from "./shell-word-parts.js";
import type { Span } from "./source/span.js";
import type { ValueProgram, VariableProgram } from "./variable-programs.js";

/**
 * What the commands of a Makefile read of its variables: which program `$(GEN)` runs where it is
 * used, and how the text of each assignment is read. The text that starts a value is a command
 * of its own; text appended to a value of the file is read with the parts before it, as one
 * command (`npx`, then `openapi-typescript -it`); text appended to a value from outside the file
 * holds arguments of a program the tool does not know.
 */

/** The evaluated assignments of each name (`$(eval FLAGS = -it)`), by index. */
function evaluatedSets({ assignments }: MakeReading): Map<string, number[]> {
  const byName = new Map<string, number[]>();
  assignments.forEach(({ name, isEvaluated }, index) => {
    if (isEvaluated) {
      const indexes = byName.get(name) ?? [];
      indexes.push(index);
      byName.set(name, indexes);
    }
  });
  return byName;
}

/** The blanks before a value, which make drops; it keeps those after the value. */
const LEADING_BLANKS_RE = /^[ \t]+/;

/**
 * The texts of the values a variable may have at a place, joined, each assignment once: those
 * of the chains of its assignments that reach it there (`lookupAt`), so an assignment for
 * another target (`other: export PATH := …`) is not read in the recipe of `gen`. A computed
 * part may be what evaluated text sets, so those sets (`evaluated`) are read too.
 */
function chainsText(
  { text, assignments }: MakeReading,
  chains: readonly MakeChain[],
  evaluated: readonly number[],
): string {
  const indexes = new Set<number>();
  for (const { segments } of chains) {
    for (const segment of segments) {
      if (segment.kind === "piece") {
        indexes.add(segment.index);
      }
    }
  }
  const isComputed = chains.some(({ segments }) =>
    segments.some(({ kind }) => kind === "computed"),
  );
  const all = isComputed ? [...indexes, ...evaluated] : [...indexes];
  return [...new Set(all)]
    .sort((left, right) => left - right)
    .flatMap((index) => {
      const assignment = assignments[index];
      return assignment === undefined
        ? []
        : [text.slice(assignment.valueStart, assignment.valueEnd).replace(LEADING_BLANKS_RE, "")];
    })
    .join(" ");
}

/**
 * The values that the branches of conditionals give a variable, one for each chain, or undefined
 * for one value, or where a part of a value is not written in the file.
 */
function branchTexts(reading: MakeReading, chains: readonly MakeChain[]): string[] | undefined {
  const isWritten = chains.every(({ segments }) => segments.every(({ kind }) => kind === "piece"));
  return isWritten && chains.length > 1
    ? chains.map((chain) => chainsText(reading, [chain], []))
    : undefined;
}

/** What `name` runs where `offset` is. */
export const programIn = (reading: MakeReading, name: string, offset: number): VariableProgram => {
  const lookup = lookupAt(reading, offset);
  return alternativesProgramOf(lookup(name), reading, lookup);
};

/**
 * What a variable that the recipe at `offset` gives to the programs it runs holds there, or
 * undefined when make does not export it, so a program gets it from outside the file.
 */
export const exportedProgram = (
  reading: MakeReading,
  name: string,
  offset: number,
): VariableProgram | undefined =>
  isExported(reading.lines, name) ? programIn(reading, name, offset) : undefined;

/**
 * The variables of a Makefile, looked up by a word as a make text writes it and by where the
 * word is in the joined text. The make text may be one that make derives: in the text eval
 * reads, `$$(GEN)` of the file is the reference `$(GEN)`.
 */
export interface MakeWordVariables {
  readonly programOf: (written: string, offset: number) => VariableProgramUse | undefined;
  /** The value of a reference where `offset` is, open when a run may give another. */
  readonly referenceOf: (written: string, offset: number) => VariableReference | undefined;
  /**
   * The text that make pastes for a reference (`$(GEN)`) where `offset` is, as the ranges of
   * the joined text whose values it joins with a space, or undefined when the tool does not know
   * it for certain: a value from outside the file, a computed one, one of several (a
   * conditional), a `!=` command, or one that eval text sets.
   */
  readonly valueAt: (written: string, offset: number) => readonly Span[] | undefined;
  /**
   * Each value make may paste for a reference where `offset` is (one per branch of the
   * conditionals that set it), as `valueAt` gives one; undefined when any is not known.
   */
  readonly valuesAt: (written: string, offset: number) => readonly (readonly Span[])[] | undefined;
}

/** A whole recipe word that the shell reads as one variable: `$FLAGS`, `"${FLAGS}"`. */
const SHELL_REFERENCE_RE = /^"?\$\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})"?$/;

/**
 * The make variable a word reads: a make reference, or a shell variable of the recipe's shell.
 * make gives that shell its value as `$(FLAGS)` reads it: an exported one, or one the
 * environment gave, which make exports with the file's value; else the shell has none.
 */
function namedVariable(written: string): string | undefined {
  const shell = SHELL_REFERENCE_RE.exec(written);
  return shell === null ? referencedName(written) : (shell[1] ?? shell[2]);
}

/** The reference of a written variable at a place, with its value as make gives it there. */
function referenceReader(
  reading: MakeReading,
  textsAt: TextsAt,
  isInValue: (offset: number) => boolean,
): MakeWordVariables["referenceOf"] {
  const names = new Set(reading.assignments.map(({ name }) => name));
  const evaluated = evaluatedSets(reading);
  const callAt = callReferences(textsAt, isInValue);
  return (written, offset) => {
    const name = namedVariable(written);
    if (name === undefined && isComputed(written)) {
      return callAt(written, offset);
    }
    if (name === undefined || !names.has(name)) {
      return undefined;
    }
    const chains = lookupAt(reading, offset)(name);
    // No assignment reaches the place (one for another target only): the value is the run's.
    if (chains.every(({ segments }) => segments.every(({ kind }) => kind === "outside"))) {
      return undefined;
    }
    const writtenValue = chainsText(reading, chains, evaluated.get(name) ?? []);
    const expanded = harmlessExpansion(textsAt(offset), chains, writtenValue, offset);
    const value = expanded ?? writtenValue;
    const valueSpans = chains.flatMap((chain) => chainRanges(reading, chain) ?? []);
    const alternatives = branchTexts(reading, chains);
    const reference = {
      ...{ written, value, reader: PARSED_COMMAND_READER, valueSpans },
      ...(alternatives === undefined ? {} : { alternatives }),
    };
    const open = chainsOpenReason(chains);
    return open === undefined ? reference : { ...reference, open };
  };
}

export function makeWordVariables(reading: MakeReading): MakeWordVariables {
  // One reading of known texts for the file: each reference is read once by name and place.
  // A word in a value is read where the value is set, which is no place make expands it: its
  // references are read as written there, so a chain of n values costs n, not n squared.
  const deepTexts = new KnownTexts(reading, true);
  const plainTexts = new KnownTexts(reading, false);
  const isInValue = valueSpansOf(reading);
  const textsAt: TextsAt = (offset) => (isInValue(offset) ? plainTexts : deepTexts);
  return {
    programOf: (written, offset) => {
      const name = referencedName(written);
      if (name === undefined) {
        return isComputed(written) ? gluedProgram(textsAt(offset), written, offset) : undefined;
      }
      return { written, program: programIn(reading, name, offset) };
    },
    referenceOf: referenceReader(reading, textsAt, isInValue),
    valueAt: (written, offset) => {
      const name = referencedName(written);
      const values = name === undefined ? undefined : valueAlternatives(reading, name, offset);
      return values?.length === 1 ? values[0] : undefined;
    },
    valuesAt: (written, offset) => {
      const name = referencedName(written);
      return name === undefined ? undefined : valueAlternatives(reading, name, offset);
    },
  };
}

export function makefileVariables(reading: MakeReading): FileVariables {
  const { text } = reading;
  const words = makeWordVariables(reading);
  const writtenOf = (word: ShellWord) => text.slice(word.start, word.end);
  return {
    programAt: (program) => words.programOf(writtenOf(program), program.start),
    referenceAt: (word) => words.referenceOf(writtenOf(word), word.start),
  };
}

/**
 * How one value that ends with an assignment's text reads that text: as commands, with what the
 * value runs and whether the text is a part after others, or, after a value from outside the
 * file, as arguments of a program the tool does not know (none, when the text runs the
 * generator itself, `GEN += npx openapi-typescript`).
 */
type ChainReading =
  | { readonly kind: "superseded"; readonly isPart: boolean }
  | { readonly kind: "outside" }
  | {
      readonly kind: "commands";
      readonly program: ValueProgram;
      readonly commands: ShellCommand[];
      readonly isPart: boolean;
    };

function chainReading(chain: MakeChain, index: number, context: ReadingContext): ChainReading {
  const { reading } = context;
  const own = reading.pieces.get(index) ?? [];
  const first = firstWordsBefore(context.firstWords, chain);
  const isAfterOutside = first !== undefined && first.kind !== "piece";
  if (isAfterOutside && !isOwnGeneratorCommand("after-outside", own[0])) {
    return { kind: "outside" };
  }
  if (context.superseded.has(chain)) {
    return { kind: "superseded", isPart: first?.kind === "piece" };
  }
  const assignment = reading.assignments[index];
  const deferred =
    assignment?.targets === undefined
      ? reading.values.final
      : lookupAt(reading, assignment.valueStart);
  const program = chainProgram(chain, reading, deferred);
  const commands = chainCommands(chain, reading, deferred);
  return { kind: "commands", program, commands, isPart: first?.kind === "piece" };
}

/**
 * What the text of the assignments of a Makefile gives the command migration. `parts` are the
 * assignments read as parts of a value after others, whose make functions' command lines are
 * read there as arguments, not as commands of their own.
 */
export interface AssignmentReadings {
  readonly commands: readonly ShellCommand[];
  readonly appended: readonly AppendedValue[];
  readonly parts: readonly number[];
}

/** What the assignments of a Makefile are read with: the values a later `+=` replaces too. */
interface ReadingContext {
  readonly reading: MakeReading;
  readonly superseded: ReadonlySet<MakeChain>;
  readonly firstWords: FirstWords;
}

/** The text of an assignment as arguments of a program that may be another one. */
function appendedToOther(index: number, reading: MakeReading): AppendedValue {
  const words = reading.words.get(index) ?? [];
  const written = `$(${reading.assignments[index]?.name ?? ""})`;
  return { words, program: { written, program: "generator-or-other" } };
}

/**
 * How the text of the assignment at `index` is read. The values that end with it may start
 * otherwise (a conditional before it); when they run different programs, its words are
 * reported, as arguments of a program that may be the generator or another one. A text that
 * ends no value (a `!=` command, which make runs where it reads it, or a plain assignment that
 * an override leaves) is read as the command it is.
 */
function assignmentReading(index: number, context: ReadingContext): AssignmentReadings {
  const { reading } = context;
  const own = reading.pieces.get(index) ?? [];
  const chains = reading.values.ending(index);
  if (chains.length === 0) {
    return { commands: own, appended: [], parts: [] };
  }
  const readings = chains.map((chain) => chainReading(chain, index, context));
  const read = readings.filter(({ kind }) => kind !== "superseded");
  const joined = read.flatMap((found) => (found.kind === "commands" ? [found] : []));
  const programs = new Set(joined.map(({ program }) => program));
  if (joined.length < read.length || programs.size > 1) {
    return { commands: [], appended: [appendedToOther(index, reading)], parts: [index] };
  }
  const commands = joined.flatMap((found) => found.commands);
  const isPart = readings.some((found) => found.kind !== "outside" && found.isPart);
  return { commands, appended: [], parts: isPart ? [index] : [] };
}

/** How the text of every assignment of a Makefile is read. */
export function assignmentReadings(reading: MakeReading): AssignmentReadings {
  const context: ReadingContext = {
    reading,
    superseded: supersededValues(reading),
    firstWords: firstWordsOf(reading),
  };
  const all = reading.assignments.map((_, index) => assignmentReading(index, context));
  return {
    commands: all.flatMap(({ commands }) => commands),
    appended: all.flatMap(({ appended }) => appended),
    parts: all.flatMap(({ parts }) => parts),
  };
}
