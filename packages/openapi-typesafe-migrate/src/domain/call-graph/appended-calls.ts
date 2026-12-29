import { opened } from "../closed-set.js";
import { commandRoles } from "../command-roles.js";
import type { FedScript } from "../shell-invocations/fed-scripts.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { passedFlags } from "../shell-policy/caller-arguments.js";
import type { PositionalSet } from "../shell-policy/positional-sets.js";
import { shellOptionsEnd } from "../shell-scripts.js";
import { ALL_WORDS, type ArgPiece, type ForwardPiece, movedSlot } from "./caller-slots.js";
import type { GraphCall } from "./graph-calls.js";
import type { CallerWords } from "./parameter-shifts.js";
import { namedSegment } from "./shell-bodies.js";
import { writtenValues } from "./shell-call-pieces.js";
import type { WordReader } from "./word-reading.js";

/**
 * The calls of a shell text whose words no command writes after the call (shell-calls.ts): the
 * use of an alias, which bash appends to the alias's value, and a `.` or `source` of a file
 * with no words, which reads the parameters of the body that sources it; and the call of a body
 * that the text does not tell.
 */

/** The programs that run a file in the shell itself, with its parameters if none are given. */
export const SOURCE_PROGRAMS: ReadonlySet<string> = new Set([".", "source"]);

/** The words of the use of an alias, which bash appends to its value: all of them, as written. */
export const APPENDED_WORDS: ForwardPiece = {
  kind: "forward",
  slot: { kind: "from", position: 1 },
  isSplit: false,
  isOneField: false,
};

const ALIAS = "alias";
const ASSIGN = "=";

/** The names that `alias` commands of a text define. */
export function aliasNames(invocations: readonly Invocation[]): Set<string> {
  return new Set(
    invocations.flatMap(({ words }) => {
      const program = commandRoles(words).program;
      return program === undefined || words[program]?.value !== ALIAS
        ? []
        : words.slice(program + 1).map((word) => word.value.split(ASSIGN, 1)[0] as string);
    }),
  );
}

/**
 * The words a file sourced with no words of its own reads: the parameters of the body that
 * sources it (bash), as the commands before it leave them.
 */
export function sourcedWords(words: CallerWords): GraphCall["pieces"] {
  if (words.kind === "replaced") {
    return [];
  }
  const slot = words.kind === "shifted" ? movedSlot(ALL_WORDS, words.shift) : ALL_WORDS;
  return [{ ...APPENDED_WORDS, slot, isOpen: words.kind === "unsure" }];
}

/**
 * The old flags that a `set` of its body gives a command whose words read the parameters by
 * their own form, not through a copy made before it. A `shift` gives none.
 */
export function passedBySet(
  invocation: Invocation,
  set: PositionalSet | undefined,
  words: WordReader,
) {
  const isRead = invocation.lexed.some((_, index) => {
    const read = words(invocation, index);
    return read.kind !== "literal" && read.isCopy !== true;
  });
  return set === undefined || set.isOnlyShift || !isRead ? undefined : set.passed;
}

/** The appended words of an `sh -c` script after the first, which is its `$0`. */
const AFTER_NAME: GraphCall["pieces"][number] = {
  ...APPENDED_WORDS,
  slot: { kind: "from", position: 2 },
};

/** The pieces of an `sh -c` script; where the call writes no `$0`, the first appended word is. */
export const scriptWords = (pieces: readonly GraphCall["pieces"][number][], isNamed: boolean) =>
  pieces.map((piece) => (piece === APPENDED_WORDS && !isNamed ? AFTER_NAME : piece));

/** Whether the word at `at` is the file a `.` or `source` command runs. */
export function isSourceOf({ words }: Invocation, at: number): boolean {
  const program = commandRoles(words).program;
  return program === at - 1 && SOURCE_PROGRAMS.has(words[program]?.value ?? "");
}

/** A command of a text and the index of the word after which its call's pieces start. */
export interface TextCall {
  readonly invocation: Invocation;
  readonly at: number;
  /** Whether another function runs the words from `at` on (word-runners.ts). */
  readonly isInner?: boolean | undefined;
  /** The indexes of the words that are its pieces, where they are not all the words after. */
  readonly indexes?: readonly number[] | undefined;
  /** What the program of the call makes of those pieces (a package manager's `--`). */
  readonly rule?: ((pieces: ArgPiece[]) => ArgPiece[]) | undefined;
}

/**
 * The call of a file a pipe gives a shell (`cat gen.sh | bash -s -- -it`): the shell's command,
 * its pieces the words after the shell's options, by the segment of the file.
 */
export function fedCall(
  { path, runner }: FedScript,
  invocations: readonly Invocation[],
): { readonly segment: string; readonly call: TextCall } | undefined {
  const segment = namedSegment(path);
  const shell = invocations.find(({ words }) => {
    const at = words[0]?.start ?? -1;
    return runner.start <= at && at < runner.end;
  });
  const program = shell === undefined ? undefined : commandRoles(shell.words).program;
  if (segment === undefined || shell === undefined || program === undefined) {
    return undefined;
  }
  return { segment, call: { invocation: shell, at: shellOptionsEnd(shell.words, program) } };
}

/**
 * The alias whose value ends with the command, if one does: bash appends the words of each use
 * of the alias to it, as a call of the value with them.
 */
export function endedAlias(invocation: Invocation, aliases: ReadonlySet<string>) {
  const { lexed, script, heldBy = [] } = invocation;
  const isLast = (lexed.at(-1)?.span.end ?? 0) >= script.text.trimEnd().length;
  return isLast ? heldBy.find((name) => aliases.has(name)) : undefined;
}

/** A call through a variable that may run any body: its words, at no known place. */
export function dynamicCall(call: GraphCall): GraphCall {
  const passed = opened(passedFlags(writtenValues(call.pieces)), "dynamic-call");
  return { ...call, pieces: [], passed, isSure: false };
}
