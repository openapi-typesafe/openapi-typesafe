import { type LexedScript, lexShell, nestedTokens } from "../shell-lexer/shell-lexer.js";
import type { ShellToken, WordPart } from "../shell-lexer/word-parts.js";
import type { Span } from "../source/span.js";
import type { CommandList } from "./shell-ast.js";

/**
 * Bash parses the script of `$(…)` and `<(…)` with the line that holds it, also inside double
 * quotes, `${…}` and `$((…))`, and the words of an array list `A=(…)`: a syntax error there is a
 * syntax error of that line (bash 5.3, `bash -n`). A backquote's script and a here-document body
 * are parsed only when they run, so they are not checked here.
 */

/** Whether the parts of a word hold a nested script with a syntax error. */
export type WordCheck = (parts: readonly WordPart[]) => boolean;

/** The shell parser, passed in so that the two modules need no import cycle. */
export type NestedParse = (
  text: string,
  tokens: readonly ShellToken[],
  options: { readonly end: number; readonly hasNestedError: WordCheck },
) => { readonly body: CommandList };

const LINE_BREAK = "\n";
/**
 * How deep the check reads `${…}` and `$((…))` inside each other, which it lexes again: a bound
 * keeps the work linear in the text. A substitution is checked once, whatever its depth.
 */
export const MAX_LEXED_DEPTH = 16;
/**
 * How deep substitutions nest before the check stops: each level is a parse on the stack. The
 * InvocationFinder reads no script that deep (MAX_SCRIPT_DEPTH), and reports it as unread.
 */
export const MAX_SUBST_DEPTH = 100;

/** Whether a list holds an Unread for a syntax error at its top level. */
const hasSyntaxUnread = (list: CommandList): boolean =>
  list.some((andOr) =>
    andOr.pipelines.some((pipeline) =>
      pipeline.commands.some((command) => command.kind === "unread" && command.reason === "syntax"),
    ),
  );

/** Where a word was lexed, and how deep inside substitutions and `${…}` / `$((…))` it is. */
interface Place {
  readonly lexed: LexedScript;
  readonly substDepth: number;
  readonly lexedDepth: number;
}

/** The syntax check of the nested scripts of one text; each substitution is read once. */
export class NestedSyntax {
  private readonly text: string;
  private readonly parse: NestedParse;
  private readonly checked = new Map<number, boolean>();

  constructor(text: string, parse: NestedParse) {
    this.text = text;
    this.parse = parse;
  }

  /** The check of the words of `lexed`, a lexed part of the text, at a substitution depth. */
  checkOf(lexed: LexedScript, substDepth = 0): WordCheck {
    return (parts) => this.partsHaveError(parts, { lexed, substDepth, lexedDepth: 0 });
  }

  private partsHaveError(parts: readonly WordPart[], place: Place): boolean {
    return parts.some((part) => this.partHasError(part, place));
  }

  private partHasError(part: WordPart, place: Place): boolean {
    switch (part.kind) {
      case "subst":
        return place.substDepth < MAX_SUBST_DEPTH && this.scriptHasError(part, place);
      case "array-list":
        return this.listHasError(nestedTokens(place.lexed, part), place);
      case "double-quoted":
        return this.partsHaveError(part.parts, place);
      case "param":
      case "arith":
        return place.lexedDepth < MAX_LEXED_DEPTH && this.bodyHasError(part.body, place);
      default:
        return false;
    }
  }

  private scriptHasError(part: Extract<WordPart, { kind: "subst" }>, place: Place): boolean {
    const known = this.checked.get(part.body.start);
    if (known !== undefined) {
      return known;
    }
    const check = this.checkOf(place.lexed, place.substDepth + 1);
    const tokens = nestedTokens(place.lexed, part);
    const { body } = this.parse(this.text, tokens, { end: part.body.end, hasNestedError: check });
    const hasError = hasSyntaxUnread(body);
    this.checked.set(part.body.start, hasError);
    return hasError;
  }

  /** An array list holds words and line breaks only; any other operator is a syntax error. */
  private listHasError(tokens: readonly ShellToken[], place: Place): boolean {
    return tokens.some((token) =>
      token.kind === "word"
        ? this.partsHaveError(token.parts, place)
        : token.kind === "operator" && token.operator !== LINE_BREAK,
    );
  }

  /** The substitutions in the body of `${…}` or `$((…))`, lexed as words of their own. */
  private bodyHasError(body: Span, place: Place): boolean {
    const lexed = lexShell({ text: this.text, span: body });
    const inner = { ...place, lexed, lexedDepth: place.lexedDepth + 1 };
    return lexed.tokens.some(
      (token) => token.kind === "word" && this.partsHaveError(token.parts, inner),
    );
  }
}
