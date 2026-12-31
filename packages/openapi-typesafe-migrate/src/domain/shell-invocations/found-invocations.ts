import type { LexedScript } from "../shell-lexer/shell-lexer.js";
import type { LexedWord } from "../shell-lexer/word-parts.js";
import type { NestedSyntax } from "../shell-parser/nested-syntax.js";
import type { SimpleCommand, UnreadReason } from "../shell-parser/shell-ast.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import type { CommandScope, HoleScope, LoopVariable } from "./command-scopes.js";
import {
  type Destination,
  EVERY_FILE,
  inputKey,
  isFileKey,
  runsUnknownPath,
  variableKey,
} from "./data-destinations.js";
import {
  configData,
  containment,
  type DataFlow,
  emptyFlow,
  liveData,
  liveKeys,
} from "./data-flow.js";
import { type DataUses, emptyUses, unsafeKeys, unsafeVariables } from "./data-safety.js";
import type { EnvBlocks } from "./env-file-writes.js";
import { type FedScript, fedScripts } from "./fed-scripts.js";
import { heldCommands } from "./held-commands.js";
import type { Written } from "./producer-texts.js";
import { type FilledHole, type RunningHoles, runningHoles } from "./running-holes.js";
import type { ScriptSpan, ScriptText } from "./script-text.js";
import { type CommandOutput, dataFilled, filledTexts, writtenParts } from "./written-texts.js";

/** What the InvocationFinder of ADR-048 finds in a shell text, for the policy. */

/** A simple command: its lexed words, the same words for the role tables, and their text. */
export interface Invocation {
  readonly script: ScriptText;
  readonly lexed: readonly LexedWord[];
  readonly words: ShellCommand;
  /** The key of the file its input is read from (`< F`, data-destinations.ts `inputKey`). */
  readonly input?: string | undefined;
  /** The variables whose values hold the command: it runs only where they are evaluated. */
  readonly heldBy?: readonly string[] | undefined;
  /** The function whose body holds the command: its callers' words are its `$1`, `$@`. */
  readonly functionName?: string | undefined;
  /** The scope of the command, for what the shell knows of its variables (command-scopes.ts). */
  readonly scope: CommandScope;
  /**
   * Whether the command runs on every path from the start of its scope: not after `&&` or
   * `||` there, nor held by a variable or a parameter expansion (variable-reach.ts).
   */
  readonly isOnEveryPath: boolean;
  /**
   * Whether the command stands where its status decides what runs: before `&&` or `||`, or in
   * the condition of an `if`, `while` or `until` (guarded-groups.ts).
   */
  readonly isTest?: boolean;
}

/** Text the shell does not run, or that the tool does not read. */
export interface UnreadText extends ScriptSpan {
  readonly text: string;
  readonly reason: UnreadReason;
}

export interface FoundInvocations {
  readonly invocations: readonly Invocation[];
  readonly unread: readonly UnreadText[];
  /**
   * The texts that fill a script inside a word (eval, `sh -c`, a pipe into a shell): what an
   * `echo` or `printf` writes there, or else an expansion's own text, whose value is code the
   * tool cannot read, so the policy decides the words it holds.
   */
  readonly filled: readonly ScriptSpan[];
  /** Text that reaches a second shell and that the tool does not model: unread text. */
  readonly writers: readonly ScriptSpan[];
  /** The texts written to files that a program reads on its own, as config: some writers. */
  readonly config: readonly ScriptSpan[];
  /** The Source spans of the words whose values the modelled texts are made of. */
  readonly anchors: readonly Span[];
  /**
   * Data that may run but reaches no shell the tool knows (the safe fallback): the policy gives
   * a step to each command in it that runs an old package.
   */
  readonly data: readonly ScriptSpan[];
  /**
   * The files that run once the text has run (`sh gen.sh`, `cat gen.sh | sh`): an earlier shell
   * of the same file system (a RUN of the stage, a step of the job) that writes one wrote code.
   */
  readonly runFiles: readonly string[];
  /**
   * Whether a shell may run a file the tool cannot name (`bash "$f"`): not where only a program
   * runs by such a path (`"$d"/gen`), which its own shebang reads.
   */
  readonly isAnyScriptRun: boolean;
  /** The files a pipe gives a shell as its script, with that shell's command (FedScript). */
  readonly fedScripts?: readonly FedScript[];
  /** The names that `for` and `select` loops set, from words only the run knows. */
  readonly loopVariables: readonly LoopVariable[];
  /** The holes of second shells' texts, each in the scope that fills it. */
  readonly holeScopes: readonly HoleScope[];
}

/** A script being read, and what the reading knows of where it is. */
export interface Reading {
  readonly script: ScriptText;
  readonly lexed: LexedScript;
  readonly depth: number;
  /** The syntax check of the nested scripts of `script.text`, shared by all its readings. */
  readonly syntax: NestedSyntax;
  /** The function whose body is read: its commands write that function's output. */
  readonly functionName?: string | undefined;
  /** The array whose list is read (`a=(…)`): its words are that array's values. */
  readonly arrayName?: string | undefined;
  /** The variables whose values hold the script read: it runs only where they are evaluated. */
  readonly heldBy?: readonly string[] | undefined;
  /** Whether the output of the script read goes into a pipe or a file, not to the terminal. */
  readonly isPiped?: boolean | undefined;
  /** Where the output of the commands read goes: the target of a compound's redirect. */
  readonly output?: Destination | undefined;
  /** Where the error of the commands read goes, when a redirect around them says. */
  readonly errors?: Destination | undefined;
  /** Where the text that a `<(…)` of the command read writes goes (reading-flow.ts). */
  readonly processInput?: Destination | undefined;
  /** Whether the commands read are in a branch, a loop, a group or after `&&` or `||`. */
  readonly isConditional?: boolean | undefined;
  /** The scope of the commands read; the text's own when none is given. */
  readonly scope?: CommandScope | undefined;
  /** Whether the commands read run after `&&` or `||` in their scope, so they may not run. */
  readonly isGuarded?: boolean | undefined;
  /** Whether the status of the commands read decides what runs (`Invocation.isTest`). */
  readonly isTest?: boolean | undefined;
  /** Whether `set -e` is on there: a list that ends with `false` ends the shell. */
  readonly isErrexit?: boolean | undefined;
  /** Whether the commands read are a part of a pipeline, which bash runs in a subshell. */
  readonly isSubshell?: boolean | undefined;
  /**
   * Whether the text read is the word of a parameter expansion (`${GEN:-npx …}`): a command line
   * that a later expansion may run, but that runs nothing where it is written.
   */
  readonly isWordText?: boolean | undefined;
  /** The GitHub Actions environment file the commands' output goes to (env-file-readings.ts). */
  readonly envFile?: string | undefined;
}

/** What a reading finds so far; the readers of unread text add to it too. */
export interface Found {
  readonly invocations: Invocation[];
  readonly unread: UnreadText[];
  readonly filled: FilledHole[];
  /** What the last commands of pipelines write, for the expansions that fill scripts. */
  readonly outputs: CommandOutput[];
  /** What reaches a second shell by a pipe or `printf -v`. */
  readonly written: Written[];
  /** Data that may run now, reaching no shell the tool knows. */
  readonly data: Written[];
  /** Data that may run later: written to a file, a function's output or an array. */
  readonly flow: DataFlow;
  /** Whether `echo` reads escapes without `-e` (`shopt -s xpg_echo`). */
  readonly isXpgEcho: boolean;
  /** The Source script, whose commands are the uses that prove data safe; none when unknown. */
  readonly source: ScriptText | undefined;
  readonly uses: DataUses;
  /** The scope of the text read: that of each command whose reading names none. */
  readonly scope: CommandScope;
  readonly loopVariables: LoopVariable[];
  readonly holeScopes: HoleScope[];
  /** The multiline values being written to each environment file (env-file-writes.ts). */
  readonly envBlocks: EnvBlocks;
}

/** Nothing found yet, in a text where `echo` reads escapes when `isXpgEcho`. */
export const emptyFound = (
  isXpgEcho: boolean,
  source?: ScriptText,
  isRunLater?: (key: string) => boolean,
  isReadAsConfig?: (key: string) => boolean,
): Found => ({
  invocations: [],
  unread: [],
  filled: [],
  outputs: [],
  written: [],
  data: [],
  flow: emptyFlow(isRunLater, isReadAsConfig),
  isXpgEcho,
  source,
  uses: emptyUses(),
  scope: { kind: "script" },
  loopVariables: [],
  holeScopes: [],
  envBlocks: new Map(),
});

/** The variables and keys that may hold code that runs: evaluated, or not proven safe. */
interface RunningData {
  readonly runKeys: readonly string[];
  readonly variables: ReadonlySet<string>;
  /** The keys that run, directly or through the readers that send them on. */
  readonly live: ReadonlySet<string>;
}

/**
 * What runs of the data a reading found: the keys that run or that some use not proven safe
 * names, then the variables that an unsafe use names, knowing which keys are live (ADR-048).
 */
function runningData(found: Found, running: Running, isInRunHole: InRunHole): RunningData {
  const { flow, uses } = found;
  const source = found.source?.text;
  const keys = [...new Set(flow.keyed.map((keyed) => keyed.key))];
  const unsafe = unsafeKeys(
    source,
    keys.filter((key) => !key.startsWith(VARIABLE)),
    uses,
  );
  const runKeys = [...flow.runKeys, ...[...running.evaluated].map(variableKey), ...unsafe];
  const live = liveKeys({ ...flow, runKeys }, isInRunHole);
  const held = found.invocations.flatMap((invocation) => invocation.heldBy ?? []);
  const arrays = keys
    .filter((key) => key.startsWith(VARIABLE))
    .map((key) => key.slice(VARIABLE.length));
  const names = new Set([...held, ...arrays]);
  const isKeyLive = (key: string): boolean => live.has(key);
  const variables = unsafeVariables({ source, names, uses, isKeyLive });
  return { runKeys: [...runKeys, ...[...variables].map(variableKey)], variables, live };
}

type Running = RunningHoles;
type InRunHole = ReturnType<typeof containment>;
const VARIABLE = variableKey("");
const isData = (hole: FilledHole): boolean => hole.sink?.kind === "data";

/**
 * The data that may run: what fills data holes, what reaches a program that may run it, and
 * what is written to a file, a function's output or an array that runs later.
 */
function allData(found: Found, runKeys: readonly string[], isInRunHole: InRunHole): Written[] {
  const later = liveData({ ...found.flow, runKeys: [...runKeys] }, isInRunHole);
  return [...dataFilled(found.filled.filter(isData), found.outputs), ...found.data, ...later];
}

/** Written texts as unread ones, whose every word that names an old package gets a step. */
const asUnread = (texts: readonly Written[]): Written[] =>
  texts.map((text) => ({ kind: "unread", text: text.text }));

/**
 * What the commands of the source text write, where that output is a value that may run (a
 * make `$(shell …)`, a just backtick): data, as a data hole's would be.
 */
function outputData(found: Found, isOutputValue: boolean): Written[] {
  const { source } = found;
  if (!isOutputValue || source === undefined) {
    return [];
  }
  const whole = { start: 0, end: source.text.length };
  return dataFilled([{ script: source, local: whole, span: whole }], found.outputs);
}

/** Whether more keys name any file than its programs of unknown paths, which give one each. */
const isAnyScriptRun = (found: Found, runKeys: readonly string[]): boolean =>
  runKeys.filter((key) => key === EVERY_FILE).length >
  found.invocations.filter(({ words }) => runsUnknownPath(words)).length;

/** What a reading found, with the texts that fill scripts as the shell writes them. */
export function foundInvocations(found: Found, isOutputValue = false): FoundInvocations {
  const scripts = found.filled.filter((hole) => hole.sink?.kind !== "data");
  const running = runningHoles(scripts);
  // Text written to a file that a program reads as config is no script: unread text.
  const config = asUnread(configData(found.flow));
  const filled = filledTexts(scripts, found.outputs, running.isRun);
  const parts = writtenParts([...filled, ...found.written, ...config]);
  const runs = found.filled.filter((hole) => isData(hole) || running.isRun(hole));
  const isInRunHole = containment(runs);
  const data = runningData(found, running, isInRunHole);
  const modelled = [
    ...allData(found, data.runKeys, isInRunHole),
    ...outputData(found, isOutputValue),
  ].flatMap((text) => (text.kind === "text" ? [text] : []));
  const isRead = (name: string): boolean => running.evaluated.has(name) || data.variables.has(name);
  const isEvaluated = (name: string): boolean => running.evaluated.has(name);
  const invocations = heldCommands(found.invocations, { isRead, isEvaluated });
  return {
    invocations,
    unread: found.unread,
    ...parts,
    anchors: [...parts.anchors, ...modelled.flatMap((text) => text.words)],
    data: modelled.map((text) => text.text),
    runFiles: [...data.live].filter(isFileKey),
    isAnyScriptRun: isAnyScriptRun(found, data.runKeys),
    config: config.map((text) => text.text),
    loopVariables: found.loopVariables,
    fedScripts: fedScripts(found.flow),
    holeScopes: found.holeScopes,
  };
}

/**
 * Whether the commands of a reading run on every path from the start of their scope: a command
 * that a variable holds or a parameter expansion's word runs elsewhere, if at all.
 */
const isOnEveryPathOf = (reading: Reading): boolean =>
  reading.isGuarded !== true && (reading.heldBy ?? []).length === 0 && reading.isWordText !== true;

/** Adds the simple command a reading finds, with what the reading knows of where it runs. */
export function addInvocation(
  found: Found,
  reading: Reading,
  command: SimpleCommand,
  words: ShellCommand,
): void {
  const { script, heldBy, functionName } = reading;
  const scope = reading.scope ?? found.scope;
  const isOnEveryPath = isOnEveryPathOf(reading);
  const test = reading.isTest === true ? { isTest: true } : {};
  const place = { heldBy, functionName, scope, isOnEveryPath, ...test };
  const input = inputKey(script.text, command.redirects);
  found.invocations.push({ script, lexed: command.words, words, input, ...place });
}
