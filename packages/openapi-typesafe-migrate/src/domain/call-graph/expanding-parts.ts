import type { WordPart } from "../shell-lexer/word-parts.js";

/** Whether a word's parts expand anything: a parameter, a substitution, an arithmetic. */
export function mayExpand(parts: readonly WordPart[]): boolean {
  return parts.some(partMayExpand);
}

function partMayExpand(part: WordPart): boolean {
  switch (part.kind) {
    case "literal":
    case "escape":
      return false;
    case "single-quoted":
      // make or just fills a hole before the shell reads the quotes around it.
      return part.holes.length > 0;
    case "double-quoted":
      return mayExpand(part.parts);
    case "param":
    case "hole":
    case "subst":
    case "arith":
    case "backquote":
    case "array-list":
      return true;
  }
}
