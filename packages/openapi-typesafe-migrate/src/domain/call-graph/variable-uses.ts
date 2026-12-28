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
/**
 * Whether a word's text may read one of the names: as a parameter, or inside a script it holds.
 * A parameter is looked up by its name, so a word costs the same however many names there are.
 */
export function mayReadAny(text: string, parts: readonly WordPart[], names: ReadonlySet<string>) {
  return parts.some((part): boolean => {
    if (part.kind === "double-quoted") {
      return mayReadAny(text, part.parts, names);
    }
    const written = text.slice(part.span.start, part.span.end);
    if (part.kind === "param") {
      const form = parameterFormOf(written);
      return form.kind === "named" && names.has(form.name);
    }
    const isScript = part.kind === "subst" || part.kind === "backquote" || part.kind === "arith";
    return (
      isScript &&
      [...names].some((name) => written.includes(`$${name}`) || written.includes(`\${${name}`))
    );
  });
}
