import { commandRoles } from "../command-roles.js";
import { pushTo } from "../list-append.js";
import type { FoundInvocations, Invocation } from "../shell-invocations/found-invocations.js";
import { calledNames, programValues, variableNames } from "../shell-policy/variable-calls.js";
import { WordRunners } from "../word-runners.js";
import { fedCall, type TextCall } from "./appended-calls.js";
import { namedSegment, owningFunction } from "./shell-bodies.js";

/** The key of the words that name the file they are written in: no segment holds a `$`. */
const OWN_FILE = "$0";
/** Such a word: `$0` or `$BASH_SOURCE`, also its last segment after a folder. */
const OWN_FILE_RE =
  /(?:^|\/)(?:\$(?:0|\{0\}|BASH_SOURCE|\{BASH_SOURCE(?:\[0\])?\})|\$\(basename "?\$\{?0\}?"?\))$/;

/** The commands of one shell text by what they may run, indexed once (shell-calls.ts). */
export class CommandIndex {
  /** The commands that run a function or an alias, by its name. */
  readonly byName = new Map<string, TextCall[]>();
  /** The words that name a file, by its last segment. */
  readonly bySegment = new Map<string, TextCall[]>();
  /** The commands of each function's bodies. */
  readonly bodies = new Map<string, Invocation[]>();
  /** The commands whose program the text does not tell. */
  readonly unresolved: Invocation[] = [];
  /** Which commands may run their own words (word-runners.ts). */
  readonly runners: WordRunners;
  private readonly names: ReturnType<typeof variableNames>;

  constructor(
    commands: readonly Invocation[],
    fedScripts: NonNullable<FoundInvocations["fedScripts"]>,
  ) {
    this.runners = new WordRunners(commands);
    this.names = variableNames(commands);
    for (const invocation of commands) {
      this.add(invocation, this.names);
    }
    // A file a pipe gives a shell is a call of the file with the words after its options.
    for (const found of fedScripts.flatMap((one) => fedCall(one, commands) ?? [])) {
      pushTo(this.bySegment, found.segment, found.call);
    }
  }

  /** The word values of a command, its program read through its variable (variable-calls.ts). */
  readonly valuesOf = (invocation: Invocation): string[] => programValues(invocation, this.names);

  /**
   * The functions that a call of a function gives another to run (`run g -it`): each word of it
   * that is a name, but in a command of a package manager, whose words name scripts.
   */
  private addInner(invocation: Invocation, program: number | undefined): void {
    if (program === undefined || !this.runners.callsRunner(invocation)) {
      return;
    }
    if (this.runners.commandAt(invocation, this.valuesOf(invocation)) !== undefined) {
      return;
    }
    for (const [at, { value }] of invocation.words.entries()) {
      if (at > program) {
        pushTo(this.byName, value, { invocation, at, isInner: true });
      }
    }
  }

  /** The commands that run the text's own file, which is `segment` in its folder. */
  ownRuns(segment: string): TextCall[] {
    return [segment, OWN_FILE]
      .flatMap((name) => this.bySegment.get(name) ?? [])
      .filter(({ invocation, at }) => this.runners.runsWordAt(invocation, at));
  }

  private add(invocation: Invocation, names: ReturnType<typeof variableNames>): void {
    const { words } = invocation;
    const functionName = owningFunction(invocation);
    const program = commandRoles(words).program;
    const word = program === undefined ? undefined : words[program];
    const called = word === undefined ? [] : calledNames(word, names);
    // A command a variable's value holds (`o="${2:-}"`) runs only where `$o` runs as a
    // command, which is an unresolved call of its own.
    const isHeld = (invocation.heldBy?.length ?? 0) > 0;
    if (called === undefined && !isHeld) {
      this.unresolved.push(invocation);
    }
    for (const name of called ?? []) {
      pushTo(this.byName, name, { invocation, at: program as number });
    }
    this.addInner(invocation, program);
    for (const [at, one] of words.entries()) {
      // A path a variable holds (`. "$L"` with `L=./lib.sh`) names the file its values name.
      if (OWN_FILE_RE.test(one.value)) {
        pushTo(this.bySegment, OWN_FILE, { invocation, at });
      }
      const values = namedSegment(one.value) === undefined ? calledNames(one, names) : [one.value];
      for (const segment of new Set((values ?? []).flatMap((value) => namedSegment(value) ?? []))) {
        pushTo(this.bySegment, segment, { invocation, at });
      }
    }
    if (functionName !== undefined) {
      pushTo(this.bodies, functionName, invocation);
    }
  }
}
