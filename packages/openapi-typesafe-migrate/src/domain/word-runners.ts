import { commandRoles } from "./command-roles.js";
import { baseNameOf } from "./launched-words.js";
import { pushTo } from "./list-append.js";
import { runsScriptsByName, SCRIPT_RUNNERS } from "./package-script-calls.js";
import type { Invocation } from "./shell-invocations/found-invocations.js";
import { readsPositional } from "./shell-lexer/parameter-forms.js";
import { firstAfter } from "./shell-policy/function-redefinitions.js";
import { parameterFrame } from "./shell-policy/positional-sets.js";
import { SHELL_BUILTINS } from "./shell-policy/shell-builtins.js";
import { isSourceCommand } from "./shell-policy/source-paths.js";
import { SHELLS } from "./shell-scripts.js";

/**
 * The commands that a call writes among the words of another program (docs/architecture/
 * migrate-call-graph.md, "Commands among the words"): `run npm run gen -- -it` with
 * `run() { "$@"; }`, `bash retry.sh pnpm gen -it`, `docker compose run web npm run gen`. A
 * function of the text runs its words only where a command of its body may; any other program
 * may, but for those that take their words as data. As for a file that a word names, the step
 * says where an old flag stands; the call is never sure, so nothing is renamed by it.
 */

/** The programs, beside the builtins, that read their words as data. */
const DATA_PROGRAMS: ReadonlySet<string> = new Set([
  ...["grep", "sed", "awk", "head", "tail", "cat", "which", "logger", "git", "mkdir", "touch"],
  ...["rm", "cp", "mv", "ln", "ls", "chmod", "stat", "basename", "dirname", "realpath", "readlink"],
]);
/** Whether a program reads its words as data, so none of them is a command. */
export const readsWordsAsData = (program: string): boolean =>
  SHELL_BUILTINS.has(program) || DATA_PROGRAMS.has(baseNameOf(program));
const EVAL = "eval";
/** The runners' names looked at in one command: a service or an image may be named `node`. */
const MAX_RUNNERS = 4;
/** The programs whose words are command lines. */
const LINE_PROGRAMS: ReadonlySet<string> = new Set([...SHELLS, EVAL, "ssh"]);
const EXPANSION_RE = /[$`]/;

const startOf = ({ words }: Invocation): number => words[0]?.start ?? 0;

/** Which commands of a text may run their own words (above). */
export class WordRunners {
  /** The commands of the bodies of each function. */
  private readonly bodies = new Map<string, Invocation[]>();
  /** The commands written in the text itself, not in a word of another one, by their starts. */
  private readonly own: readonly Invocation[];
  private readonly starts: readonly number[];
  /** Whether each function runs its words; false while it is being read, for a cycle. */
  private readonly known = new Map<string, boolean>();

  /** Whether the text sources a file, which may define a function of any other name. */
  private readonly hasSource: boolean;

  constructor(invocations: readonly Invocation[]) {
    this.hasSource = invocations.some(({ words }) => isSourceCommand(words));
    this.own = invocations
      .filter(({ heldBy }) => heldBy === undefined)
      .sort((left, right) => startOf(left) - startOf(right));
    this.starts = this.own.map(startOf);
    for (const invocation of invocations) {
      const { owner } = parameterFrame(invocation.scope);
      if (owner.kind === "function") {
        pushTo(this.bodies, owner.name, invocation);
      }
    }
  }

  /** Whether a command calls a function, of the text or a sourced one, that may run its words. */
  callsRunner({ words }: Invocation): boolean {
    const name = words[commandRoles(words).program ?? -1]?.value;
    return (
      name !== undefined && (this.hasSource || this.bodies.has(name)) && this.mayRunWords(name)
    );
  }

  /**
   * The index of the word that starts a package manager's or a task runner's command among the
   * words of another program or a launcher (`docker run img`), given the values of the command.
   */
  commandAt(invocation: Invocation, values: readonly string[]): number | undefined {
    const { program } = commandRoles(invocation.words);
    if (program === undefined || runsScriptsByName(values)) {
      return undefined;
    }
    const at = values
      .flatMap((value, index) =>
        index > 0 && SCRIPT_RUNNERS.has(baseNameOf(value)) ? [index] : [],
      )
      .slice(0, MAX_RUNNERS)
      .find((index) => runsScriptsByName(values.slice(index)));
    // A launcher runs the words up to its program, any other program those it may take for one.
    const mayRun = at !== undefined && (at <= program || this.mayRunWords(values[program] ?? ""));
    return mayRun && this.isCommandLine(invocation) ? at : undefined;
  }

  /**
   * Whether a command is no guess: the text reads each quoted word of a program it does not know
   * as a command (`warn "pnpm $a differs from pnpm $b"`), whose words are no commands again.
   */
  private isCommandLine({ heldBy, words: [first] }: Invocation): boolean {
    if (heldBy === undefined || heldBy.length > 0 || first === undefined) {
      return true;
    }
    let at = firstAfter(this.starts, first.start) - 1;
    // A command in a `$(…)` before the word starts after the one that holds the word.
    while (at >= 0 && (this.own[at]?.words.at(-1)?.end ?? 0) <= first.start) {
      at -= 1;
    }
    const holder = this.own[at];
    const name = holder?.words[commandRoles(holder.words).program ?? 0]?.value ?? "";
    return (
      holder?.words.some(({ value }) => LINE_PROGRAMS.has(baseNameOf(value))) === true ||
      (this.bodies.has(name) && this.isRunner(name))
    );
  }

  /** Whether a command runs its word at `at`: as its program, or as one its program may run. */
  runsWordAt({ words }: Invocation, at: number): boolean {
    const program = commandRoles(words).program ?? words.length;
    return at === program || (at > program && this.mayRunWords(words[program]?.value ?? ""));
  }

  /** Whether the program or function of a name may run the words it gets. */
  private mayRunWords(name: string): boolean {
    return this.bodies.has(name) ? this.isRunner(name) : !readsWordsAsData(name);
  }

  private isRunner(name: string): boolean {
    const known = this.known.get(name);
    if (known !== undefined) {
      return known;
    }
    this.known.set(name, false);
    const isRunner = (this.bodies.get(name) ?? []).some((command) => this.mayRunCallers(command));
    this.known.set(name, isRunner);
    return isRunner;
  }

  /**
   * Whether a command of a body may run the words of the body's callers: its program is an
   * expansion, which may be one of them or a copy, or it gives them to one that may run them.
   */
  private mayRunCallers({ words }: Invocation): boolean {
    const program = commandRoles(words).program;
    const word = program === undefined ? undefined : words[program];
    if (word === undefined || program === undefined) {
      return false;
    }
    const isPassing = words.slice(program + 1).some(({ raw }) => readsPositional(raw));
    return (
      EXPANSION_RE.test(word.raw) ||
      (isPassing && (word.value === EVAL || this.mayRunWords(word.value)))
    );
  }
}
