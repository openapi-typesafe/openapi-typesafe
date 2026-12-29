import type { RecipeHeader } from "./just-recipe-parameters.js";

/** The attribute lines right above a recipe's header: `[script]`, `[private, no-cd]`. */

const LINE_BREAK = "\n";
/** An attribute line above a recipe: `[script]`, `[private, script('python3')]`. */
const ATTRIBUTE_LINE_RE = /^[ \t]*\[[^\n]*\][ \t]*\r?$/;

/** The attribute lines of a recipe, from the one nearest its header up. */
export function attributeLines(text: string, header: RecipeHeader): string[] {
  const lines: string[] = [];
  for (let lineEnd = header.start - 1; text[lineEnd] === LINE_BREAK; ) {
    const lineStart = text.lastIndexOf(LINE_BREAK, lineEnd - 1) + 1;
    const line = text.slice(lineStart, lineEnd);
    if (!ATTRIBUTE_LINE_RE.test(line)) {
      break;
    }
    lines.push(line);
    lineEnd = lineStart - 1;
  }
  return lines;
}
