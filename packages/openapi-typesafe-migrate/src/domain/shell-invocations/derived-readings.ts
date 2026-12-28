import { appendAll } from "../list-append.js";
import { lexShell } from "../shell-lexer/shell-lexer.js";
import type { ShellToken } from "../shell-lexer/word-parts.js";
import { NestedSyntax } from "../shell-parser/nested-syntax.js";
import { parseShell } from "../shell-parser/shell-parser.js";
import { sourceSpan } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import type { Found, Reading } from "./found-invocations.js";
import { type DerivedScript, heldNames } from "./nested-scripts.js";
import { textSpan } from "./producer-texts.js";
import { derivedScript } from "./script-text.js";
import { retagged } from "./written-texts.js";

/** The variable an expansion is: `$x`, `${x}`, and the elements of an array (`${a[*]}`). */
const VARIABLE_RE = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)(?:\[[^\]]*\])?\})$/;

/** The variable an expansion's text reads, if it is one. */
function expandedVariable(text: string): string | undefined {
  const match = VARIABLE_RE.exec(text);
  return match?.[1] ?? match?.[2];
}

/** Reads the tokens of a script (invocation-finder.ts). */
export type ReadTokens = (
  found: Found,
  reading: Reading,
  tokens: readonly ShellToken[],
  span: Span,
) => void;

/**
 * Reads a derived script one level deeper, in the scope its reading gives (its holes are
 * filled where it is written): its commands are held by the variables that hold it, and what a
 * backquote's commands write goes into the backquote.
 */
export function readDerived(
  found: Found,
  reading: Reading,
  nested: DerivedScript,
  readTokens: ReadTokens,
): void {
  const script = derivedScript(
    reading.script,
    nested.expanded,
    nested.isNamedInPlace,
    nested.placeholderArgs ?? reading.script.placeholderArgs,
  );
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
    appendAll(found.outputs, retagged(inside, reading.script, nested.backquote));
  }
}

/**
 * The holes of a derived text, at their place in the script it is derived from, with what runs
 * that text and the variable each hole expands (`$x`), so an eval of `$x` runs `x`'s value.
 */
export function addFilled(found: Found, reading: Reading, nested: DerivedScript): void {
  const { expanded, sink } = nested;
  for (const hole of expanded.holes) {
    const local = sourceSpan(expanded.derived.map, hole);
    if (local !== undefined) {
      const variable = expandedVariable(expanded.derived.text.slice(hole.start, hole.end));
      const filled = textSpan(reading.script, local);
      found.filled.push({ ...filled, sink, variable });
      found.holeScopes.push({ offset: filled.span.start, scope: reading.scope ?? found.scope });
    }
  }
}
