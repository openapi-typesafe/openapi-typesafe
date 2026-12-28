import type { Finding } from "../argument-findings.js";
import { commandRoles } from "../command-roles.js";
import { appendAll } from "../list-append.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { Span } from "../source/span.js";
import type { SourceSite } from "./shell-effects.js";
import { expandsName } from "./text-values.js";

/**
 * A rename in a command that a plain set holds (`GEN_CMD="npx openapi-typescript …"`, with no
 * program after it) edits the value only where a shell the tool reads uses the variable: the
 * text expands it, a file that sources the text expands it or exports what it sources
 * (`SourceSite.isUsedBySourcers`), or the text exports all it sets (`set -a`). A value that no
 * such shell uses is data that a reader the tool does not see may take (`dotenv` in Node), so
 * its old name gets a step at the word, and a renamed flag in it needs none beside that step.
 * A set that a program gets (`export GEN=…`, `cross-env GEN=… node x.js`) is decided by its
 * readers (value-readers.ts): renamed where every reader is one the tool reads, else kept.
 */

/** A text that exports every variable it sets from there on. */
const ALL_EXPORT_RE = /\bset\s+(?:-[a-z]*a|-o\s+allexport)\b/;

/** Whether a text uses a name: it expands it, or exports all it sets (`set -a`). */
export const usesName = (name: string, text: string): boolean =>
  expandsName(name, text) || ALL_EXPORT_RE.test(text);

export function unrunValueFindings(
  findings: readonly Finding[],
  text: string,
  site: SourceSite | undefined,
): Finding[] {
  const isUsed = new Map<string, boolean>();
  const isUsedValue = (name: string) => {
    if (!isUsed.has(name)) {
      isUsed.set(name, usesName(name, text) || site?.isUsedBySourcers?.(name) === true);
    }
    return isUsed.get(name) === true;
  };
  let plainSets: readonly Span[] | undefined;
  return findings.flatMap((finding): Finding[] => {
    const { change, edit } = finding;
    const name = change !== undefined && "inValueOf" in change ? change.inValueOf : undefined;
    if (name === undefined || edit === undefined || isUsedValue(name)) {
      return [finding];
    }
    plainSets ??= plainSetSpans(text);
    if (!isInPlainSet(edit.start, plainSets)) {
      return [finding];
    }
    return change?.kind === "command-renamed" ? [valueStep(edit, change.location, text)] : [];
  });
}

/** The step for the old name that a rename in an unused value would edit. */
export function valueStep({ start, end }: Span, location: string, text: string): Finding {
  const manualStep = {
    kind: "old-name-in-command",
    location,
    word: text.slice(start, end),
  } as const;
  return { offset: start, manualStep, wordSpan: { start, end } };
}

/** The words of the text's commands that only set variables, with no program, by start. */
function plainSetSpans(text: string): Span[] {
  const spans: Span[] = [];
  for (const { words } of findInvocations(text).invocations) {
    if (commandRoles(words).program === undefined) {
      appendAll(
        spans,
        words.map(({ start, end }) => ({ start, end })),
      );
    }
  }
  return spans.sort((one, other) => one.start - other.start);
}

/** Whether an offset lies in a set word of a command with no program. */
function isInPlainSet(offset: number, spans: readonly Span[]): boolean {
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((spans[middle]?.start ?? 0) <= offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const span = spans[low - 1];
  return span !== undefined && offset < span.end;
}
