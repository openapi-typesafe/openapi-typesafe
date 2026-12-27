import { commandRoles } from "./command-roles.js";
import type { MakeChain } from "./make-chains.js";
import {
  type FirstCommand,
  firstCommand,
  type ProgramSite,
  replacedCommand,
  wordsProgram,
} from "./make-program-walk.js";
import {
  joinedCommands,
  type MakeReading,
  referencedName,
  type ValueLookup,
} from "./make-programs.js";
import { type WalkBranch, type WalkStep, walkReferences } from "./make-reference-walk.js";
import type { ShellCommand } from "./shell-word-parts.js";

/** The commands a value's first command expands to. */
type Expansion = readonly ShellCommand[];

/**
 * A command of a value with the reference that is its program word replaced as make expands it
 * (`G := $(G) openapi-typescript` after `G := npx`), so its words are read with the program they
 * run. When the variable's values run different programs, or one the tool cannot read, the
 * command stays as written, and the reference says which program it may be. The references are
 * walked as the program is (make-reference-walk.ts).
 */
function expandedCommands(first: FirstCommand, reading: MakeReading): Expansion {
  const { deferred } = first.lookups;
  const visiting = new Set<string>();
  const rules = {
    step: (command: FirstCommand) => expansionStep(command, reading, visiting),
    join: (results: readonly Expansion[]) => uniqueCommands(results.flat()),
    remember: (chain: MakeChain, commands: Expansion) =>
      reading.programs.rememberCommands(chain, deferred, commands),
  };
  return walkReferences(first, rules, { visiting, programs: reading.programs });
}

/** The command as it stands, or the reference that is its program word. */
function expansionStep(
  { words, lookups }: FirstCommand,
  reading: MakeReading,
  visiting: Set<string>,
): WalkStep<FirstCommand, Expansion> {
  const { program = 0 } = commandRoles(words);
  const word = words[program];
  const target = referencedName(word === undefined ? "" : reading.text.slice(word.start, word.end));
  if (target === undefined) {
    return { kind: "done", result: [words] };
  }
  const site = { words, program, lookups };
  const branches = () => expansionBranches(site, target, reading, visiting);
  return { kind: "reference", target, onCycle: [words], branches };
}

/**
 * What each value of `target` gives the reference, when all of them run one program; else the
 * command as it stands. A command that is the reference alone expands as the value does, which
 * is read once (ChainPrograms).
 */
function expansionBranches(
  site: ProgramSite,
  target: string,
  reading: MakeReading,
  visiting: Set<string>,
): WalkBranch<FirstCommand, Expansion>[] {
  const { words, lookups } = site;
  const chains = lookups.own(target);
  const replaced = chains.map((chain) => replacedCommand(site, chain, reading));
  const known = replaced.flatMap((command) => (command === "run-time" ? [] : [command]));
  const programs = new Set(
    known.map((one) => wordsProgram(one.words, reading, one.lookups, visiting)),
  );
  if (known.length < replaced.length || programs.size !== 1) {
    return [{ step: { kind: "done", result: [words] }, whole: undefined }];
  }
  const isWhole = words.length === 1;
  return chains.map((chain, index) => {
    const commands = isWhole ? reading.programs.knownCommands(chain, lookups.deferred) : undefined;
    if (commands !== undefined) {
      return { step: { kind: "done", result: commands }, whole: undefined };
    }
    const command = known[index] as FirstCommand;
    return { step: { kind: "next", command }, whole: isWhole ? chain : undefined };
  });
}

/**
 * Each command once, by the places of its words: values that expand to the same words (two
 * branches that each name the one before, `B2 := $(B1)` under `ifdef` and `else`) give one, so
 * the commands do not double at each branch of a chain.
 */
function uniqueCommands(commands: readonly ShellCommand[]): ShellCommand[] {
  const key = (command: ShellCommand) =>
    command.map(({ start, end }) => `${start}:${end}`).join(",");
  return [...new Map(commands.map((command) => [key(command), command])).values()];
}

/** The commands of a value, its first one with a leading reference expanded. */
export function chainCommands(
  chain: MakeChain,
  reading: MakeReading,
  deferred: ValueLookup,
): ShellCommand[] {
  const joined = joinedCommands(chain.segments, reading);
  const [first, ...rest] = joined;
  const found = firstCommand(chain, reading, deferred);
  if (first === undefined || found === undefined || found === "run-time") {
    return joined;
  }
  return [...expandedCommands({ words: first, lookups: found.lookups }, reading), ...rest];
}
