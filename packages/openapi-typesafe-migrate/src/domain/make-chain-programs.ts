import { type MakeChain, partsKeyOf } from "./make-chains.js";
import type { ShellCommand } from "./shell-word-parts.js";
import type { ValueProgram } from "./variable-programs.js";

/** The values of a variable, by its name, in one place of the file. */
type Lookup = (name: string) => readonly MakeChain[];

/** Results by the parts of a value and the place its names are looked up in. */
type Known<Value> = Map<string, Map<Lookup, Value>>;

/**
 * What each value of a Makefile runs, and its first command with the reference that is its
 * program word expanded, each read once per value and per place its names are looked up in. So
 * a chain of n variables that each run the one before (`P1 := $(P0)`) costs n, not n squared,
 * and needs no depth bound. A value is known by its parts, since each lookup lists its values
 * anew. A walk that meets a variable it is already in (a cycle) cuts there; a result that a cut
 * gave depends on where the walk began, so it is not kept (callers compare `cutCount`).
 */
export class ChainPrograms {
  private readonly programs: Known<ValueProgram> = new Map();
  private readonly commands: Known<readonly ShellCommand[]> = new Map();
  private cuts = 0;

  /** The program of a value if it is known. */
  knownProgram(chain: MakeChain, lookup: Lookup): ValueProgram | undefined {
    return this.programs.get(partsKeyOf(chain))?.get(lookup);
  }

  /** Keeps the program of a value that a walk with no cut read. */
  rememberProgram(chain: MakeChain, lookup: Lookup, program: ValueProgram): void {
    remember(this.programs, partsKeyOf(chain), lookup, program);
  }

  /** The expanded first command of a value if it is known. */
  knownCommands(chain: MakeChain, lookup: Lookup): readonly ShellCommand[] | undefined {
    return this.commands.get(partsKeyOf(chain))?.get(lookup);
  }

  /** Keeps the expanded first command of a value that a walk with no cut read. */
  rememberCommands(chain: MakeChain, lookup: Lookup, commands: readonly ShellCommand[]): void {
    remember(this.commands, partsKeyOf(chain), lookup, commands);
  }

  /** Notes that a walk met a variable it is already in. */
  cut(): void {
    this.cuts += 1;
  }

  /** How many cuts the walks have made: unchanged over a read means no cut shaped it. */
  cutCount(): number {
    return this.cuts;
  }
}

function remember<Value>(known: Known<Value>, key: string, lookup: Lookup, value: Value): void {
  const ofChain = known.get(key) ?? new Map<Lookup, Value>();
  known.set(key, ofChain);
  ofChain.set(lookup, value);
}
