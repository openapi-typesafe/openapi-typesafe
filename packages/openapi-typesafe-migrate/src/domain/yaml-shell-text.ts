import type { DocumentString } from "./config-documents.js";
import { type VariableReferences, withVariableReferences } from "./yaml-environments.js";

const LINE_BREAK = "\n";
const FOLDED_BREAK = " ";
const TEXT_RE = /\S/;

/**
 * The text with each line break between two lines with text folded to a space; a line break next
 * to a blank line stays. A regular expression that looks back and ahead over the blanks around
 * each line break (`(?<=\S[^\S\n]*)\n(?=[^\S\n]*\S)`) reads a long blank run again at each
 * break, so the lines are read once each here.
 */
export function foldedLines(text: string): string {
  const lines = text.split(LINE_BREAK);
  const hasText = lines.map((line) => TEXT_RE.test(line));
  const parts: string[] = [];
  for (const [index, line] of lines.entries()) {
    const isFolded = hasText[index - 1] === true && hasText[index] === true;
    parts.push(...(index === 0 ? [] : [isFolded ? FOLDED_BREAK : LINE_BREAK]), line);
  }
  return parts.join("");
}

/**
 * The shell text of a value: where YAML folds a line break to a space, so does the shell text,
 * and a reference that the runner replaces is read as the variable it names. The replacements
 * keep the length, so offsets into it are offsets into the value as written.
 */
export function shellText(
  text: string,
  value: DocumentString,
  references?: VariableReferences,
): string {
  const slice = text.slice(value.content.start, value.content.end);
  const unfolded = value.isFolded ? foldedLines(slice) : slice;
  return withVariableReferences(unfolded, references);
}
