import { ASSIGNMENT_RE } from "../shell-assignments.js";
import { delimiterOf } from "../shell-lexer/shell-syntax.js";
import type { LexedWord } from "../shell-lexer/word-parts.js";
import {
  expectWord,
  type HeredocSlot,
  hasArrayList,
  next,
  nextStart,
  type ParserState,
  ParseStop,
  peek,
  plainWord,
  previousEnd,
} from "./parser-state.js";
import type { Redirect, SimpleCommand } from "./shell-ast.js";

/** Simple commands and redirections (POSIX 2.7, 2.9.1). */

/** The redirection operators of POSIX and bash; each takes the word after it. */
const REDIRECTIONS: ReadonlySet<string> = new Set([
  "<",
  ">",
  ">>",
  ">|",
  "<>",
  "<&",
  ">&",
  "<<",
  "<<-",
  "<<<",
  "&>",
  "&>>",
]);
const HEREDOC = "<<";
const HEREDOC_STRIPPING_TABS = "<<-";
const DIGITS_RE = /^\d+$/;

export const isRedirection = (operator: string | undefined): boolean =>
  operator !== undefined && REDIRECTIONS.has(operator);

/** Whether a word is the file descriptor of the redirection glued after it (`2>&1`). */
function isDescriptor(state: ParserState, word: LexedWord): boolean {
  const after = state.tokens[state.pos + 1];
  const plain = plainWord(state, word);
  return (
    plain !== undefined &&
    DIGITS_RE.test(plain) &&
    after?.kind === "operator" &&
    after.span.start === word.span.end &&
    isRedirection(after.operator)
  );
}

/** The here-document that a `<<` or `<<-` opens with its delimiter word. */
function heredocOf(state: ParserState, operator: string, target: LexedWord): HeredocSlot {
  const written = state.text.slice(target.span.start, target.span.end);
  const slot: HeredocSlot = {
    delimiter: delimiterOf(written),
    isQuoted: target.parts.some((part) => part.kind !== "literal"),
    stripsTabs: operator === HEREDOC_STRIPPING_TABS,
    isTabStripped: operator === HEREDOC_STRIPPING_TABS,
    body: undefined,
  };
  state.pending.push(slot);
  return slot;
}

/** The redirection at the cursor: its operator and target, which bash requires. */
export function parseRedirect(state: ParserState, operator: string): Redirect {
  next(state);
  const target = expectWord(state);
  const isHeredoc = operator === HEREDOC || operator === HEREDOC_STRIPPING_TABS;
  return { operator, target, heredoc: isHeredoc ? heredocOf(state, operator, target) : undefined };
}

/** The redirections after a compound command (`{ …; } > log`). */
export function parseRedirects(state: ParserState): Redirect[] {
  const redirects: Redirect[] = [];
  for (let token = peek(state); token !== undefined; token = peek(state)) {
    if (token.kind === "operator" && isRedirection(token.operator)) {
      redirects.push(parseRedirect(state, token.operator));
    } else if (token.kind === "word" && isDescriptor(state, token)) {
      next(state);
    } else {
      break;
    }
  }
  return redirects;
}

/**
 * The builtins whose arguments bash reads as assignments, so `declare A=(x)` is no syntax error
 * while `echo A=(x)` is (bash 5.3); a quoted name (`"declare"`) is no such builtin.
 */
const DECLARATION_BUILTINS: ReadonlySet<string> = new Set([
  "alias",
  "declare",
  "eval",
  "export",
  "let",
  "local",
  "readonly",
  "typeset",
]);

/**
 * Where an array list `NAME=(…)` may stand in a simple command, as its words come: before the
 * command name, or after a declaration builtin; and nowhere after a redirection that follows a
 * word (`X=1 >o A=(x)` is a syntax error, `>o A=(x)` is not; bash 5.3).
 */
interface ArrayListPlace {
  hasName: boolean;
  isAllowed: boolean;
  isLocked: boolean;
}

/** Takes the next word of a simple command; an array list where bash takes none stops. */
function takeWord(state: ParserState, place: ArrayListPlace, word: LexedWord): void {
  if ((place.isLocked || !place.isAllowed) && hasArrayList(word)) {
    throw new ParseStop("syntax");
  }
  const isAssignment = ASSIGNMENT_RE.test(state.text.slice(word.span.start, word.span.end));
  if (!place.hasName && !isAssignment) {
    place.hasName = true;
    place.isAllowed = DECLARATION_BUILTINS.has(plainWord(state, word) ?? "");
  }
  next(state);
}

/** The simple command at the cursor: its words and redirections, up to a control operator. */
export function parseSimpleCommand(state: ParserState): SimpleCommand {
  const start = nextStart(state);
  const words: LexedWord[] = [];
  const redirects: Redirect[] = [];
  const place: ArrayListPlace = { hasName: false, isAllowed: true, isLocked: false };
  for (let token = peek(state); token !== undefined; token = peek(state)) {
    if (token.kind === "operator" && isRedirection(token.operator)) {
      redirects.push(parseRedirect(state, token.operator));
      place.isLocked ||= words.length > 0;
    } else if (token.kind === "word" && !isDescriptor(state, token)) {
      words.push(token);
      takeWord(state, place, token);
    } else if (token.kind === "word") {
      next(state);
    } else {
      break;
    }
  }
  if (words.length === 0 && redirects.length === 0) {
    throw new ParseStop("syntax");
  }
  return { kind: "simple", span: { start, end: previousEnd(state) }, words, redirects };
}
