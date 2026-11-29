import type { Finding, Locate } from "../argument-findings.js";
import { PACKAGE_RENAMES } from "../package-names.js";
import type { UnreadText } from "../shell-invocations/invocation-finder.js";

/**
 * Text that bash does not run (after a syntax error) or that the tool does not read (past the
 * depth limit) is never silence (ADR-048): each run of it between blanks and operators that
 * names an original package gets a step, so the user checks it. Nothing in it is renamed.
 */

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A whole name: no name character glued before or after it (`xopenapi-typescript` is none). */
const OLD_NAME_RE = new RegExp(
  `(?<![\\w.-])(?:${[...PACKAGE_RENAMES.keys()].map(escapeRegExp).join("|")})(?![\\w-])`,
  "g",
);
/** What ends a run: a blank, or an operator that bash reads between words. */
const RUN_END_RE = /[\s;&|()<>]/;

/** The run of `text` around `at` between blanks and operators. */
function runAround(text: string, at: number): { start: number; end: number } {
  let start = at;
  let end = at;
  while (start > 0 && !RUN_END_RE.test(text[start - 1] as string)) {
    start--;
  }
  while (end < text.length && !RUN_END_RE.test(text[end] as string)) {
    end++;
  }
  return { start, end };
}

/** The steps of one unread text: one per run that names an original package. */
function unreadSteps(unread: UnreadText, locate: Locate): Finding[] {
  const { text, span } = unread;
  // A text read again after quote removal has no offset per character here: such steps name
  // the place where the unread text starts.
  const isInPlace = span.end - span.start === text.length;
  const found: Finding[] = [];
  let runEnd = 0;
  for (const match of text.matchAll(OLD_NAME_RE)) {
    if (match.index >= runEnd) {
      const run = runAround(text, match.index);
      const offset = isInPlace ? span.start + run.start : span.start;
      const word = text.slice(run.start, run.end);
      found.push({
        offset,
        manualStep: { kind: "old-name-in-command", location: locate(offset), word },
      });
      runEnd = run.end;
    }
  }
  return found;
}

/** The steps of the texts that are not read. */
export const unreadFindings = (unread: readonly UnreadText[], locate: Locate): Finding[] =>
  unread.flatMap((text) => unreadSteps(text, locate));
