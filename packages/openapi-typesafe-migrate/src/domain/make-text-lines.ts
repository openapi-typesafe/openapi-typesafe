/**
 * The lines of a Makefile's text and the variables they assign or export: the line reads of the
 * value readers (make-value-readers.ts), read once per text (make-text-index.ts).
 */

const ASSIGNED_NAME_RE = /^([A-Za-z_][\w.-]*)[ \t]*[:?+!]*=/;
const ASSIGNMENT_PREFIXES: ReadonlySet<string> = new Set(["override", "export"]);
const EXPORT_WORD = "export";
const EXPORT_ALL = ".EXPORT_ALL_VARIABLES:";
const BLANKS_RE = /\s+/;

/** A line of the text and where it starts. */
export interface PlacedLine {
  readonly text: string;
  readonly start: number;
}

/** The lines of a text with their starts. */
export function placedLines(text: string): PlacedLine[] {
  let start = 0;
  return text.split("\n").map((line) => {
    const placed = { text: line, start };
    start += line.length + 1;
    return placed;
  });
}

/** The variable a line assigns (`N = …`, `override export N := …`), if it assigns one. */
export function assignedName(line: string): string | undefined {
  const words = line.trimStart().split(BLANKS_RE);
  const at = words.findIndex((word) => !ASSIGNMENT_PREFIXES.has(word));
  return ASSIGNED_NAME_RE.exec(words.slice(Math.max(at, 0)).join(" "))?.[1];
}

/** The names the text exports, or all for `.EXPORT_ALL_VARIABLES:`. */
export function exportedNames(lines: readonly PlacedLine[]): Set<string> | "all" {
  const names = new Set<string>();
  for (const { text } of lines) {
    const line = text.trimStart();
    if (line.startsWith(EXPORT_ALL)) {
      return "all";
    }
    const words = line.split(BLANKS_RE);
    if (words[0] === EXPORT_WORD) {
      const assigned = assignedName(line);
      for (const name of assigned === undefined ? words.slice(1) : [assigned]) {
        names.add(name);
      }
    }
  }
  return names;
}
