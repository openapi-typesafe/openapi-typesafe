import { commandRoles } from "./command-roles.js";
import { runsGenerator } from "./file-variables.js";
import type { MakeAlternatives, MakeChain } from "./make-chains.js";
import { choiceArguments, expansionsIn } from "./make-expansions.js";
import {
  hasWords,
  IMMEDIATE_OPERATORS,
  isComputed,
  joinedCommands,
  type MakeReading,
  referencedName,
  type ValueLookup,
} from "./make-programs.js";
import { referenceCloses } from "./make-reference-closes.js";
import {
  type WalkBranch,
  type WalkRules,
  type WalkStep,
  walkReferences,
} from "./make-reference-walk.js";
import { PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import type { ShellCommand } from "./shell-word-parts.js";
import {
  alternativesProgram,
  type ValueProgram,
  type VariableProgram,
} from "./variable-programs.js";

/**
 * The program a Makefile value runs, by walking the references that are its program word
 * (`P1 := $(P0)`): a reference with one value is followed in a loop and a value read whole is
 * read once (make-chain-programs.ts), so a chain of any length is read exactly, with no depth
 * bound, in linear work.
 */

const asValueProgram = (program: VariableProgram): ValueProgram =>
  program === "generator-or-other" ? "run-time" : program;

/** A reference in a choice's argument: its text is not plain. */
const REFERENCE = "$";

/** Where the names of a value are looked up: its own, and those of a recursive value. */
export interface Lookups {
  readonly own: ValueLookup;
  readonly deferred: ValueLookup;
}

/** The first command of a value, and where its names are looked up. */
export interface FirstCommand {
  readonly words: ShellCommand;
  readonly lookups: Lookups;
}

/**
 * The first command of a value, from its first part with words: undefined for an empty value,
 * "run-time" for one from outside the file or computed, whose words the tool does not know.
 */
export function firstCommand(
  chain: MakeChain,
  reading: MakeReading,
  deferred: ValueLookup,
): FirstCommand | "run-time" | undefined {
  const start = chain.segments.findIndex((segment) => hasWords(segment, reading.pieces));
  const first = chain.segments[start];
  if (first === undefined || first.kind !== "piece") {
    return first === undefined ? undefined : "run-time";
  }
  const [words = []] = joinedCommands(chain.segments.slice(start), reading);
  const operator = reading.assignments[first.index]?.operator ?? "";
  const own = IMMEDIATE_OPERATORS.has(operator)
    ? (name: string) => reading.values.before(first.index, name)
    : deferred;
  return { words, lookups: { own, deferred } };
}

/** A command whose program word is a reference, and where its names are looked up. */
export interface ProgramSite {
  readonly words: ShellCommand;
  readonly program: number;
  readonly lookups: Lookups;
}

/** The command a value gives a reference in its place: the value's first command there. */
export function replacedCommand(
  { words, program, lookups }: ProgramSite,
  chain: MakeChain,
  reading: MakeReading,
): FirstCommand | "run-time" {
  const found = firstCommand(chain, reading, lookups.deferred) ?? { words: [], lookups };
  if (found === "run-time") {
    return found;
  }
  const joined = [...words.slice(0, program), ...found.words, ...words.slice(program + 1)];
  return { words: joined, lookups: found.lookups };
}

/**
 * What a command of a value runs. A reference as its program word (`$(NPX) openapi-typescript`,
 * `G := $(G) openapi-typescript`) is replaced by the first command of each value the variable
 * has, as make expands it, so the program can come from either side (make-reference-walk.ts).
 */
export function wordsProgram(
  words: ShellCommand,
  reading: MakeReading,
  lookups: Lookups,
  visiting: Set<string>,
): ValueProgram {
  const { deferred } = lookups;
  const rules: WalkRules<FirstCommand, ValueProgram> = {
    step: (command) => programStep(command, reading),
    join: (results) => asValueProgram(alternativesProgram(results)),
    remember: (chain, program) => reading.programs.rememberProgram(chain, deferred, program),
  };
  return walkReferences({ words, lookups }, rules, { visiting, programs: reading.programs });
}

/** What a command runs, or the reference that is its program word. */
function programStep(
  { words, lookups }: FirstCommand,
  reading: MakeReading,
): WalkStep<FirstCommand, ValueProgram> {
  const { program = 0 } = commandRoles(words);
  const word = words[program];
  const written = word === undefined ? "" : reading.text.slice(word.start, word.end);
  const target = referencedName(written);
  if (target === undefined) {
    const isLast = program === words.length - 1;
    const result = isComputed(written)
      ? callProgram(written, isLast)
      : runsGenerator(words)
        ? "generator"
        : "other";
    return { kind: "done", result };
  }
  const site = { words, program, lookups };
  const branches = () => lookups.own(target).map((chain) => programBranch(site, chain, reading));
  return { kind: "reference", target, onCycle: "other", branches };
}

/**
 * What a program word that is one call of a choice function runs (`$(if x,npx …,npx other)`,
 * `$(strip npx …)`): each argument it may give, read as a command (ADR-048, eighteenth review).
 * A call that may give nothing leaves the next word the program, which this does not read: it
 * runs nothing where it is the last word, else what the run decides. Any other call is computed.
 */
function callProgram(written: string, isLast: boolean): ValueProgram {
  const whole = { start: 0, end: written.length };
  const [call, ...others] = expansionsIn(written, referenceCloses(written), whole);
  const isWhole = call?.start === 0 && call.end === written.length && others.length === 0;
  const choice = isWhole ? choiceArguments(written, whole) : undefined;
  if (choice === undefined) {
    return "run-time";
  }
  const nothing: ValueProgram = isLast ? "other" : "run-time";
  const options = choice.found.map((argument) =>
    optionProgram(written.slice(argument.start, argument.end), nothing),
  );
  const mayGiveNothing = !choice.isDecided || choice.found.length === 0;
  return asValueProgram(alternativesProgram(mayGiveNothing ? [...options, nothing] : options));
}

/** What one argument of a choice runs as a command: `nothing` when it has none. */
function optionProgram(text: string, nothing: ValueProgram): ValueProgram {
  if (text.includes(REFERENCE)) {
    return "run-time";
  }
  const [command, ...others] = PARSED_COMMAND_READER.commands(text);
  if (command === undefined) {
    return nothing;
  }
  // Make pastes the text as code: the flags after it go to its last command, not its first.
  if (others.length > 0) {
    return "run-time";
  }
  return runsGenerator(command) ? "generator" : "other";
}

/**
 * What a value gives a reference. A command that is the reference alone runs what the value
 * runs, which is read once (ChainPrograms).
 */
function programBranch(
  site: ProgramSite,
  chain: MakeChain,
  reading: MakeReading,
): WalkBranch<FirstCommand, ValueProgram> {
  const isWhole = site.words.length === 1;
  const known = isWhole ? reading.programs.knownProgram(chain, site.lookups.deferred) : undefined;
  if (known !== undefined) {
    return { step: { kind: "done", result: known }, whole: undefined };
  }
  const next = replacedCommand(site, chain, reading);
  const step =
    next === "run-time" ? { kind: "done", result: next } : { kind: "next", command: next };
  return { step: step as WalkStep<FirstCommand, ValueProgram>, whole: isWhole ? chain : undefined };
}

/** What a value runs; `deferred` gives the values of the variables a recursive value uses. */
export function chainProgram(
  chain: MakeChain,
  reading: MakeReading,
  deferred: ValueLookup,
  visiting: Set<string> = new Set(),
): ValueProgram {
  const found = firstCommand(chain, reading, deferred);
  if (found === undefined) {
    return "other";
  }
  return found === "run-time" ? found : wordsProgram(found.words, reading, found.lookups, visiting);
}

/** What a variable runs from its values. */
export const alternativesProgramOf = (
  alternatives: MakeAlternatives,
  reading: MakeReading,
  deferred: ValueLookup,
  visiting: readonly string[] = [],
): VariableProgram =>
  alternativesProgram(
    alternatives.map((chain) => chainProgram(chain, reading, deferred, new Set(visiting))),
  );
