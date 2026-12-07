import { lexShell } from "../shell-lexer/shell-lexer.js";
import type { ShellToken } from "../shell-lexer/word-parts.js";
import { NestedSyntax } from "../shell-parser/nested-syntax.js";
import { parseShell } from "../shell-parser/shell-parser.js";
import type { Span } from "../source/span.js";
import { addFilled, type Found, type Reading } from "./found-invocations.js";
import { type DerivedScript, heldNames } from "./nested-scripts.js";
import { derivedScript } from "./script-text.js";
import { retagged } from "./written-texts.js";

/** Reads the tokens of a script (invocation-finder.ts). */
export type ReadTokens = (
  found: Found,
  reading: Reading,
  tokens: readonly ShellToken[],
  span: Span,
) => void;

/**
 * Reads a derived script one level deeper, in the scope its reading gives: its holes are filled
 * where it is written, its commands are held by the variables that hold it, and what a
 * backquote's commands write goes into the backquote.
 */
export function readDerived(
  found: Found,
  reading: Reading,
  nested: DerivedScript,
  readTokens: ReadTokens,
): void {
  addFilled(found, reading, nested);
  const script = derivedScript(reading.script, nested.expanded, nested.isNamedInPlace);
  const lexed = lexShell({ text: script.text, holes: script.holes });
  const syntax = new NestedSyntax(script.text, parseShell);
  const before = found.outputs.length;
  const { sink } = nested;
  const arrayName = sink?.kind === "variable" && sink.isArray === true ? sink.name : undefined;
  const heldBy = [...(reading.heldBy ?? []), ...heldNames(nested)];
  const depth = reading.depth + 1;
  const derived = { script, lexed, depth, syntax, arrayName, heldBy, scope: reading.scope };
  readTokens(found, derived, lexed.tokens, { start: 0, end: script.text.length });
  if (nested.backquote !== undefined) {
    const inside = found.outputs.splice(before);
    found.outputs.push(...retagged(inside, reading.script, nested.backquote));
  }
}
