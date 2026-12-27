import { textArgumentSpans } from "./shell-invocations/text-arguments.js";
import type { Span } from "./source/span.js";

/**
 * The uses of an exported value's name in the texts of other files (ADR-048, round 27): a text
 * that writes the name and does not set it may read it from the environment, in any form (`$G`,
 * `${G:-x}`, `process.env.G`, `os.environ["G"]`, `%G%`, `${{ env.G }}`). No list of reader forms
 * is kept: a form the tool does not know must not leave the readers closed, so any whole word is
 * a use, and only a text that sets the name itself reads its own value.
 */

/** The characters of a variable name, which a longer name has around the one looked for. */
const NAME_CHARACTER_RE = /[A-Za-z0-9_]/;
/** What follows a name that a text sets: `G=`, `G :=`, `G ?=`, `G +=`, not `G ==`. */
const SET_AFTER_RE = /^[ \t]*[:?+]?=(?!=)/;
/** What follows a YAML key or a just parameter: `G:` then a blank or the end. */
const KEY_AFTER_RE = /^:(?:[ \t]|$)/;
/** What may stand before a key on its line: blanks and a list dash. */
const KEY_BEFORE_RE = /^[ \t]*(?:-[ \t]+)?$/;
const NEWLINE = "\n";

/** How a whole-word occurrence of a name is written: as a set of it, or as another use. */
function isSetAt(text: string, at: number, name: string): boolean {
  const after = text.slice(at + name.length, at + name.length + 4);
  if (SET_AFTER_RE.test(after)) {
    return true;
  }
  const lineStart = text.lastIndexOf(NEWLINE, at - 1) + 1;
  return KEY_AFTER_RE.test(after) && KEY_BEFORE_RE.test(text.slice(lineStart, at));
}

/** The offsets of the whole-word occurrences of a name in a text. */
function wholeWords(text: string, name: string): number[] {
  const found: number[] = [];
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const before = at === 0 ? "" : (text[at - 1] as string);
    const after = text[at + name.length] ?? "";
    if (!NAME_CHARACTER_RE.test(before) && !NAME_CHARACTER_RE.test(after)) {
      found.push(at);
    }
  }
  return found;
}

/** Whether an offset is inside one of the spans. */
const isInSpans = (spans: readonly Span[], at: number): boolean =>
  spans.some(({ start, end }) => start <= at && at < end);

/**
 * The offset of the first use of `name` in a text that does not set it, or undefined: the text
 * then gets the value from its environment, so it reads the exported one. In a shell script, a
 * use that `echo` or `printf` only prints reads nothing (round 28, ev-docker-env-safe).
 */
export function environmentUseIn(text: string, name: string, isShell = false): number | undefined {
  const occurrences = wholeWords(text, name);
  if (occurrences.some((at) => isSetAt(text, at, name))) {
    return undefined;
  }
  if (!isShell || occurrences.length === 0) {
    return occurrences[0];
  }
  const printed = textArgumentSpans(text, "printed");
  return occurrences.find((at) => !isInSpans(printed, at));
}
