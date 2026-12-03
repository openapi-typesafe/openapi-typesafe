import type { LexedWord } from "../shell-lexer/word-parts.js";
import type { UnreadReason } from "../shell-parser/shell-ast.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import type { ScriptSink } from "./nested-scripts.js";
import type { Written } from "./producer-texts.js";
import type { ScriptSpan, ScriptText } from "./script-text.js";
import { type CommandOutput, dataFilled, filledTexts, writtenParts } from "./written-texts.js";

/** What the InvocationFinder of ADR-048 finds in a shell text, for the policy. */

/** A simple command: its lexed words, the same words for the role tables, and their text. */
export interface Invocation {
  readonly script: ScriptText;
  readonly lexed: readonly LexedWord[];
  readonly words: ShellCommand;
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
  /** The Source spans of the words whose values the modelled texts are made of. */
  readonly anchors: readonly Span[];
  /**
   * Data that may run but reaches no shell the tool knows (the safe fallback): the policy gives
   * a step to each command in it that runs an old package.
   */
  readonly data: readonly ScriptSpan[];
}

/**
 * An expansion that fills a derived script, with what runs that script (none for a text that
 * may not run), and the variable the expansion reads (`$x`, `"${x}"`), if it is one.
 */
export interface FilledHole extends ScriptSpan {
  readonly sink?: ScriptSink | undefined;
  readonly variable?: string | undefined;
}

/** The variable an expansion is: `$x`, `${x}`. */
const VARIABLE_RE = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})$/;

/** The variable an expansion's text reads, if it is one. */
export function expandedVariable(text: string): string | undefined {
  const match = VARIABLE_RE.exec(text);
  return match?.[1] ?? match?.[2];
}

/**
 * Whether the script of each hole runs: an eval's or `sh -c`'s, or a variable's value where an
 * eval or `sh -c` expands that variable, through other variables too (`y=$x; eval "$y"`).
 */
function runningHoles(holes: readonly FilledHole[]): (hole: FilledHole) => boolean {
  const reads = new Map<string, string[]>();
  const pending: string[] = [];
  for (const hole of holes) {
    if (hole.variable === undefined) {
      continue;
    }
    if (hole.sink?.kind === "run") {
      pending.push(hole.variable);
    } else if (hole.sink?.kind === "variable") {
      const names = reads.get(hole.sink.name) ?? [];
      names.push(hole.variable);
      reads.set(hole.sink.name, names);
    }
  }
  const evaluated = new Set<string>();
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (!evaluated.has(name)) {
      evaluated.add(name);
      pending.push(...(reads.get(name) ?? []));
    }
  }
  return (hole) =>
    hole.sink?.kind === "run" || (hole.sink?.kind === "variable" && evaluated.has(hole.sink.name));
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
  /** Data that may run, reaching no shell the tool knows. */
  readonly data: Written[];
  /** Whether `echo` reads escapes without `-e` (`shopt -s xpg_echo`). */
  readonly isXpgEcho: boolean;
}

/** Nothing found yet, in a text where `echo` reads escapes when `isXpgEcho`. */
export const emptyFound = (isXpgEcho: boolean): Found => ({
  invocations: [],
  unread: [],
  filled: [],
  outputs: [],
  written: [],
  data: [],
  isXpgEcho,
});

/** What a reading found, with the texts that fill scripts as the shell writes them. */
export function foundInvocations(found: Found): FoundInvocations {
  const isData = (hole: FilledHole): boolean => hole.sink?.kind === "data";
  const scripts = found.filled.filter((hole) => !isData(hole));
  const parts = writtenParts([
    ...filledTexts(scripts, found.outputs, runningHoles(scripts)),
    ...found.written,
  ]);
  const data = [...dataFilled(found.filled.filter(isData), found.outputs), ...found.data];
  const modelled = data.flatMap((text) => (text.kind === "text" ? [text] : []));
  return {
    invocations: found.invocations,
    unread: found.unread,
    ...parts,
    anchors: [...parts.anchors, ...modelled.flatMap((text) => text.words)],
    data: modelled.map((text) => text.text),
  };
}
