/**
 * Where make's references end: a `$(` or `${` ends at the close of the same kind that matches it
 * on its logical line, as make reads a reference.
 */

/** The close of each opening parenthesis or brace of make's references. */
const CLOSE_OF: Readonly<Record<string, string>> = { "(": ")", "{": "}" };
const OPEN_OF: Readonly<Record<string, string>> = { ")": "(", "}": "{" };
const BACKSLASH = "\\";
const LINE_BREAK = "\n";

/** Whether the line break at `index` ends a logical line: no odd run of `\` before it. */
function endsLogicalLine(text: string, index: number): boolean {
  let count = 0;
  for (let at = index - 1; at >= 0 && text[at] === BACKSLASH; at--) {
    count++;
  }
  return count % 2 === 0;
}

/**
 * Where the reference that each `(` or `{` opens ends, after the close that matches it on the
 * same logical line, read in one pass. Make matches a close of the same kind only (`$(a{)` is
 * closed by its `)`), and a reference never runs past the end of its line.
 */
export function referenceCloses(text: string): ReadonlyMap<number, number> {
  const closes = new Map<number, number>();
  const open: Record<string, number[]> = { "(": [], "{": [] };
  for (let at = 0; at < text.length; at++) {
    const char = text[at] as string;
    if (CLOSE_OF[char] !== undefined) {
      open[char]?.push(at);
    } else if (OPEN_OF[char] !== undefined) {
      const start = open[OPEN_OF[char] as string]?.pop();
      if (start !== undefined) {
        closes.set(start, at + 1);
      }
    } else if (char === LINE_BREAK && endsLogicalLine(text, at)) {
      open["("] = [];
      open["{"] = [];
    }
  }
  return closes;
}
