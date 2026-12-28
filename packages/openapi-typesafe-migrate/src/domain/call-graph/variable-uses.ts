import { parameterFormOf } from "../shell-lexer/parameter-forms.js";
import type { WordPart } from "../shell-lexer/word-parts.js";

/**
 * How a word of a shell command uses a variable as a whole (`"$s"`, `${args[@]}`): the reading
 * of copies of parameters (parameter-copies.ts) and of the values that reach a word.
 */

/** How a word uses a variable as a whole. */
export interface VariableUse {
  readonly name: string;
  readonly isQuoted: boolean;
  /** `[@]` or `[*]`, where the use reads an array's elements. */
  readonly elements: "all" | "star" | undefined;
}

/** The one part of a word, inside one pair of double quotes at most. */
export function onlyPart(
  parts: readonly WordPart[],
): { part: WordPart; isQuoted: boolean } | undefined {
  const [part, ...rest] = parts;
  if (part === undefined || rest.length > 0) {
    return undefined;
  }
  if (part.kind !== "double-quoted") {
    return { part, isQuoted: false };
  }
  const inner = onlyPart(part.parts);
  return inner === undefined ? undefined : { part: inner.part, isQuoted: true };
}

/** The variable a word uses as a whole and unchanged, if it is one. */
export function variableUse(text: string, parts: readonly WordPart[]): VariableUse | undefined {
  const only = onlyPart(parts);
  if (only?.part.kind !== "param") {
    return undefined;
  }
  const form = parameterFormOf(text.slice(only.part.span.start, only.part.span.end));
  if (form.kind !== "named" || form.isChanged === true) {
    return undefined;
  }
  return { name: form.name, isQuoted: only.isQuoted, elements: form.elements };
}
