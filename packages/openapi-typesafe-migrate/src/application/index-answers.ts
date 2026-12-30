import { readJustCommandLine } from "../domain/call-graph/just-command-line.js";
import { oldFlagsIn, SeenFlags } from "../domain/call-graph/seen-flags.js";
import { pushTo } from "../domain/list-append.js";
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

const locationOf = ({ path, line }: ProjectCommand): string => `${path}:${line}`;

/**
 * Whether a command may run another one that starts at `just`. A command line of just itself has a
 * call in the graph for each recipe it runs, so with none for a name it runs another.
 */
const mayRunJust = (values: readonly string[]): boolean =>
  readJustCommandLine(values) === undefined &&
  !readsWordsAsData(programName(values)) &&
  values.some((value) => programName([value]) === JUST);

export class IndexAnswers {
  /** The calls of each script by its name. */
  readonly scripts = new Map<string, SeenFlags>();
  /** The commands with old flags and a known program, by their place. */
  private readonly flagged = new Map<string, ProjectCommand[]>();

  constructor(index: ProjectCommandIndex | undefined) {
    for (const command of index?.commands ?? []) {
      const program = programName(command.values);
      // An assignment (`CMD="pnpm gen -it"`) has no program: it runs its words later, if at all.
      const isKnown = program !== "" && !expandsWord(program);
      if (isKnown && oldFlagsIn(command.values).length > 0) {
        pushTo(this.flagged, locationOf(command), command);
      }
    }
    for (const { command, name, passed } of index?.calls.sites ?? []) {
      if (this.flagged.has(locationOf(command))) {
        const calls = this.scripts.get(name) ?? new SeenFlags();
        calls.add(locationOf(command), passed);
        this.scripts.set(name, calls);
      }
    }
  }

  /** Whether a command that writes a word and the flags is proven to call no such callee. */
  runsOther(isRecipe: boolean, location: string, word: string, flags: readonly string[]): boolean {
    return (this.flagged.get(location) ?? []).some(({ values }) => {
      const given = oldFlagsIn(values);
      // The first word is no argument: the lines of an array are read as commands too.
      const hasWord = values.slice(1).some((value) => value.split(BLANKS_RE).includes(word));
      const isOther = !isRecipe || !mayRunJust(values);
      return hasWord && isOther && flags.every((flag) => given.includes(flag));
    });
  }
}
