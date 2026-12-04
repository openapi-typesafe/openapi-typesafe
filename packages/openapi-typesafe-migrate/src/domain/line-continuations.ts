/**
 * A `\` before a line break joins the line to the next one where a shell reads it, and `\\` is
 * one escaped `\`: so an odd run of them continues a line, an even one does not. Just joins its
 * recipe lines by a rule of its own (just-scripts.ts).
 */

const BACKSLASH = "\\";
const CARRIAGE_RETURN = "\r";

/**
 * Whether the line from `lineStart` that ends at `lineBreak` (its line feed, or the end of the
 * text) continues on the next one: an odd run of `\` before it, before the CR of a CR LF.
 */
export function isContinuedLine(text: string, lineStart: number, lineBreak: number): boolean {
  let count = 0;
  const last = text[lineBreak - 1] === CARRIAGE_RETURN ? lineBreak - 2 : lineBreak - 1;
  for (let at = last; at >= lineStart && text[at] === BACKSLASH; at--) {
    count++;
  }
  return count % 2 === 1;
}
