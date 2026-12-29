import { commandRoles } from "./command-roles.js";
import { baseNameOf } from "./launched-words.js";
import { pushTo } from "./list-append.js";
import { runsScriptsByName, SCRIPT_RUNNERS } from "./package-script-calls.js";
import type { Invocation } from "./shell-invocations/found-invocations.js";
import { readsPositional } from "./shell-lexer/parameter-forms.js";
import { parameterFrame } from "./shell-policy/positional-sets.js";
import { SHELL_BUILTINS } from "./shell-policy/shell-builtins.js";
import { isSourceCommand } from "./shell-policy/source-paths.js";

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
const EVAL = "eval";
const EXPANSION_RE = /[$`]/;

/** Which commands of a text may run their own words (above). */
export class WordRunners {
  /** The commands of the bodies of each function. */
  private readonly bodies = new Map<string, Invocation[]>();
  /** Whether each function runs its words; false while it is being read, for a cycle. */
  private readonly known = new Map<string, boolean>();

  /** Whether the text sources a file, which may define a function of any other name. */
  private readonly hasSource: boolean;

  constructor(invocations: readonly Invocation[]) {
    this.hasSource = invocations.some(({ words }) => isSourceCommand(words));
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
   * words of another program, given the word values of the command.
   */
  commandAt(invocation: Invocation, values: readonly string[]): number | undefined {
    const program = commandRoles(invocation.words).program;
    const at = values.findIndex(
      (value, index) => index > (program ?? values.length) && SCRIPT_RUNNERS.has(baseNameOf(value)),
    );
    const isCommand =
      at >= 0 &&
      !runsScriptsByName(values) &&
      this.mayRunWords(values[program ?? 0] ?? "") &&
      runsScriptsByName(values.slice(at));
    return isCommand ? at : undefined;
  }

  /** Whether a command runs its word at `at`: as its program, or as one its program may run. */
  runsWordAt({ words }: Invocation, at: number): boolean {
    const program = commandRoles(words).program ?? words.length;
    return at === program || (at > program && this.mayRunWords(words[program]?.value ?? ""));
  }

  /** Whether the program or function of a name may run the words it gets. */
  private mayRunWords(name: string): boolean {
    return this.bodies.has(name)
      ? this.isRunner(name)
      : !(SHELL_BUILTINS.has(name) || DATA_PROGRAMS.has(baseNameOf(name)));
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
