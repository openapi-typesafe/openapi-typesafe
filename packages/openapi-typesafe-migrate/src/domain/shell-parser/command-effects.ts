import type { LexedWord, WordPart } from "../shell-lexer/word-parts.js";
import type { Command, CommandList, Redirect, SimpleCommand } from "./shell-ast.js";
import { READING_CHANGES, STATE_BUILTINS } from "./state-builtins.js";

/**
 * What commands change of the shell's state and what of it they read, from their syntax alone
 * (ADR-048, step 5 review round 4): the effect summary that tells whether commands read the same
 * in any text around them. It knows the language, not programs: assignments, the builtins of
 * state-builtins.ts, function definitions, loop variables, redirections to files and
 * here-documents write state; expansions and redirections from files read it. What programs do
 * with their arguments is the reader's to say (shell-invocations/script-effects.ts).
 */

export interface CommandEffects {
  /** Whether they change state a later command may read (above). */
  readonly isWriting: boolean;
  /** Whether they read state an earlier command may set: an expansion, a file given by `<`. */
  readonly isReading: boolean;
  /** Whether they change how any later command reads (`READING_CHANGES`, a function). */
  readonly isReshaping: boolean;
}

/** The effects being summed over the commands of a text. */
interface Summing {
  isWriting: boolean;
  isReading: boolean;
  isReshaping: boolean;
}

/** A name followed by `=` or `+=`, with an optional array index: an assignment word. */
const ASSIGNMENT_RE = /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/;
/** A redirection target that is no file: a descriptor, or `-` that closes one. */
const DESCRIPTOR_TARGET_RE = /^(?:\d+|-)$/;
const NULL_DEVICE = "/dev/null";
const INPUT_OPERATORS: ReadonlySet<string> = new Set(["<", "<&"]);
const HERE_STRING = "<<<";
/** Builtins that run the command in their next words (`command eval …`). */
const PREFIX_BUILTINS: ReadonlySet<string> = new Set(["command", "builtin"]);
const OPTION_PREFIX = "-";
const PRINTF = "printf";
const PRINTF_TO_VARIABLE = "-v";

/** The value of a word that is written without expansions, as the shell reads it; else none. */
export function plainValue(text: string, word: LexedWord): string | undefined {
  let value = "";
  for (const part of word.parts) {
    if (part.kind === "literal") {
      value += text.slice(part.span.start, part.span.end);
    } else if (part.kind === "escape") {
      value += text.slice(part.span.start + 1, part.span.end);
    } else if (part.kind === "single-quoted" && !part.isAnsiC && part.holes.length === 0) {
      value += text.slice(part.body.start, part.body.end);
    } else if (
      part.kind === "double-quoted" &&
      part.parts.every((inner) => inner.kind === "literal")
    ) {
      value += text.slice(part.body.start, part.body.end);
    } else {
      return undefined;
    }
  }
  return value;
}

/** Whether the parts of a word read state, and whether they run commands, which may write it. */
function sumParts(sum: Summing, parts: readonly WordPart[]): void {
  for (const part of parts) {
    if (part.kind === "double-quoted") {
      sumParts(sum, part.parts);
    } else if (part.kind === "param" || part.kind === "arith") {
      sum.isReading = true;
    } else if (part.kind === "subst" || part.kind === "backquote" || part.kind === "array-list") {
      sum.isReading = true;
      sum.isWriting = true;
    }
  }
}

/** The redirections of a command: files written or read, and here-documents, as state. */
function sumRedirects(sum: Summing, text: string, redirects: readonly Redirect[]): void {
  for (const redirect of redirects) {
    sumParts(sum, redirect.target.parts);
    const target = plainValue(text, redirect.target);
    const isFile =
      target === undefined || (!DESCRIPTOR_TARGET_RE.test(target) && target !== NULL_DEVICE);
    if (redirect.heredoc !== undefined) {
      sum.isWriting = true;
    } else if (redirect.operator === HERE_STRING || !isFile) {
    } else if (INPUT_OPERATORS.has(redirect.operator)) {
      sum.isReading = true;
    } else {
      sum.isWriting = true;
    }
  }
}

/** The program word of a simple command, past assignments and `command` or `builtin`. */
function programOf(text: string, command: SimpleCommand): string | undefined {
  let isPrefixed = false;
  for (const word of command.words) {
    const value = plainValue(text, word);
    if (value !== undefined && !isPrefixed && ASSIGNMENT_RE.test(value)) {
      continue;
    }
    if (value !== undefined && PREFIX_BUILTINS.has(value)) {
      isPrefixed = true;
      continue;
    }
    if (isPrefixed && value?.startsWith(OPTION_PREFIX) === true) {
      continue;
    }
    return value;
  }
  return undefined;
}

/** The effects of a simple command (above). */
function sumSimple(sum: Summing, text: string, command: SimpleCommand): void {
  const [first] = command.words;
  const firstValue = first === undefined ? undefined : plainValue(text, first);
  if (firstValue !== undefined && ASSIGNMENT_RE.test(firstValue)) {
    sum.isWriting = true;
  }
  const program = programOf(text, command);
  const change = program === undefined ? undefined : STATE_BUILTINS.get(program);
  if (change !== undefined) {
    sum.isWriting = true;
    sum.isReshaping ||= READING_CHANGES.has(change);
  }
  if (
    program === PRINTF &&
    command.words.some((word) => plainValue(text, word) === PRINTF_TO_VARIABLE)
  ) {
    sum.isWriting = true;
  }
  for (const word of command.words) {
    sumParts(sum, word.parts);
  }
  sumRedirects(sum, text, command.redirects);
}

/** The command lists directly inside a compound command. */
function innerLists(command: Command): readonly CommandList[] {
  switch (command.kind) {
    case "subshell":
    case "group":
      return [command.body];
    case "if":
      return [
        ...command.branches.flatMap((branch) => [branch.condition, branch.body]),
        ...(command.otherwise === undefined ? [] : [command.otherwise]),
      ];
    case "loop":
      return [command.condition, command.body];
    case "for":
      return [command.body];
    case "case":
      return command.clauses.map((clause) => clause.body);
    default:
      return [];
  }
}

/** The effects of a command of any kind, the commands inside it too. */
function sumCommand(sum: Summing, text: string, command: Command): void {
  if (command.kind === "simple") {
    sumSimple(sum, text, command);
    return;
  }
  if (command.kind === "unread" || command.kind === "function" || command.kind === "coproc") {
    // A definition changes which command a name runs; unread text may do anything.
    sum.isWriting = true;
    sum.isReading ||= command.kind === "unread";
    sum.isReshaping = true;
    return;
  }
  if (command.kind === "for") {
    sum.isWriting = true;
    for (const item of command.items) {
      sumParts(sum, item.parts);
    }
  }
  if (command.kind === "case") {
    sumParts(sum, command.subject.parts);
  }
  for (const list of innerLists(command)) {
    sumList(sum, text, list);
  }
  sumRedirects(sum, text, command.redirects);
}

function sumList(sum: Summing, text: string, list: CommandList): void {
  for (const andOr of list) {
    for (const pipeline of andOr.pipelines) {
      for (const command of pipeline.commands) {
        sumCommand(sum, text, command);
      }
    }
  }
}

/** The effects of commands of `text`, the commands inside them too. */
export function commandEffects(text: string, commands: readonly Command[]): CommandEffects {
  const sum: Summing = { isWriting: false, isReading: false, isReshaping: false };
  for (const command of commands) {
    sumCommand(sum, text, command);
  }
  return sum;
}
