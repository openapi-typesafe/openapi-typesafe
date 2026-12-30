import { CallPlaces, type WrittenPlace } from "../domain/call-graph/call-places.js";
import { readJustCommandLine } from "../domain/call-graph/just-command-line.js";
import { oldFlagsIn, SeenFlags } from "../domain/call-graph/seen-flags.js";
import { type ProjectCommand, programName } from "../domain/project-commands.js";
import { expandsWord } from "../domain/shell-policy/caller-arguments.js";
import { readsWordsAsData } from "../domain/word-runners.js";
import type { ProjectCommandIndex } from "./project-command-index.js";

/**
 * What the command index answers for the net (docs/architecture/migrate-call-graph.md, "The answer
 * record"): the calls of package.json scripts it saw, and the commands that are proven to call
 * no script or recipe of a name.
 */

const BLANKS_RE = /\s+/;
const JUST = "just";

/**
 * Whether a command may run another one that starts at `just`. A command line of just itself has a
 * call in the graph for each recipe it runs, so with none for a name it runs another.
 */
const mayRunJust = (values: readonly string[]): boolean =>
  readJustCommandLine(values) === undefined &&
  !readsWordsAsData(programName(values)) &&
  values.some((value) => programName([value]) === JUST);

/** Whether a command has old flags and a program; `CMD="pnpm gen -it"` runs its words later. */
function isFlagged({ values }: ProjectCommand): boolean {
  const program = programName(values);
  return program !== "" && !expandsWord(program) && oldFlagsIn(values).length > 0;
}

/** The old flags and the words of a command, read once: a text may ask for each of its words. */
const readWords = ({ values }: ProjectCommand) => ({
  flags: new Set(oldFlagsIn(values)),
  // The first word is no argument: the lines of an array are read as commands too.
  words: new Set(values.slice(1).flatMap((value) => value.split(BLANKS_RE))),
  mayRunJust: mayRunJust(values),
});

export class IndexAnswers {
  /** The calls of each script by its name. */
  readonly scripts = new Map<string, SeenFlags>();
  /** The commands with old flags and a known program, by their place. */
  private readonly flagged = new CallPlaces<ReturnType<typeof readWords>>();

  constructor(index: ProjectCommandIndex | undefined) {
    const flagged = new Set(index?.commands.filter(isFlagged));
    for (const command of flagged) {
      this.flagged.add(command, readWords(command));
    }
    for (const { command, name, passed } of index?.calls.sites ?? []) {
      if (flagged.has(command)) {
        const calls = this.scripts.get(name) ?? new SeenFlags();
        calls.add(command, passed);
        this.scripts.set(name, calls);
      }
    }
  }

  /** Whether a command that writes a word and the flags is proven to call no such callee. */
  runsOther(isRecipe: boolean, at: WrittenPlace, word: string, flags: readonly string[]): boolean {
    const isOther = (one: ReturnType<typeof readWords>) =>
      one.words.has(word) && !(isRecipe && one.mayRunJust);
    const others = this.flagged.at(at).filter(isOther);
    return others.some((one) => flags.every((flag) => one.flags.has(flag)));
  }
}
