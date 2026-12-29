import { FLAG_RENAMES } from "../package-names.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import { splitFields } from "../shell-policy/caller-arguments.js";
import { holdsOldFlag, literalRuns, mayBeginFlag, mayHideFlag } from "./flag-places.js";

/**
 * What a word gives the generator that the tool does not see as it is written (docs/architecture/
 * migrate-call-graph.md, "Flag places"): `$F` hides the flag of `F="b.yaml -it"`. The shell reads
 * a value whole where every use of it is quoted, and in its fields where one is not, so each
 * word has an answer for both; which one holds is known where the words reach the generator.
 */

/**
 * `none`: its literal parts rule an old flag out. `any`: the tool does not see what it gives.
 * `flag`: a value the text writes is an old flag, wherever the generator reads it.
 */
export type HiddenFlag = "none" | "any" | "flag";

/** What a word hides, read as one word and in the fields the shell splits it into (above). */
export interface HiddenFlags {
  readonly whole: HiddenFlag;
  readonly split: HiddenFlag;
}

export const NO_HIDDEN_FLAGS: HiddenFlags = { whole: "none", split: "none" };
/** A word of any text. */
export const ANY_HIDDEN_FLAGS: HiddenFlags = { whole: "any", split: "any" };

/** An expansion in a value's text; no shell text holds the character. */
const EXPANSION = "\u0000";
const OPTION_PREFIX = "-";
const ASSIGN = "=";

/** The answer for a word that may be any of several. */
function strongest(found: readonly HiddenFlag[]): HiddenFlag {
  if (found.includes("flag")) {
    return "flag";
  }
  return found.includes("any") ? "any" : "none";
}

/** The answer for one of several words, each read whole and split. */
export const anyOf = (words: readonly HiddenFlags[]): HiddenFlags => ({
  whole: strongest(words.map(({ whole }) => whole)),
  split: strongest(words.map(({ split }) => split)),
});

/** What one field hides: a literal start `-` may be the start of a flag that `+=` ends. */
function fieldHides(field: string): HiddenFlag {
  const at = field.indexOf(EXPANSION);
  if (at >= 0) {
    return mayBeginFlag(field.slice(0, at)) ? "any" : "none";
  }
  if (FLAG_RENAMES.has(field.split(ASSIGN)[0] as string)) {
    return "flag";
  }
  return field.startsWith(OPTION_PREFIX) ? "any" : "none";
}

/**
 * What the parts of a value or a word hide. Where the text sets another separator (open-names.ts)
 * the shell may start a field at any place, so an old flag anywhere in the text counts.
 */
export function partsHide(
  text: string,
  parts: readonly WordPart[],
  isSeparatorKnown: boolean,
): HiddenFlags {
  const written = literalRuns(text, parts)
    .map((run) => run ?? EXPANSION)
    .join("");
  const fields = splitFields([written]).map(fieldHides);
  const isUnknown = !isSeparatorKnown && (written.includes(EXPANSION) || holdsOldFlag(written));
  return { whole: fieldHides(written), split: strongest(isUnknown ? [...fields, "any"] : fields) };
}

/** What a word that is known only by its text after quote removal hides. */
export function textHides(value: string): HiddenFlags {
  const answer = (isHiding: boolean): HiddenFlag => (isHiding ? "any" : "none");
  return {
    whole: answer(mayHideFlag(value)),
    split: answer(splitFields([value]).some(mayHideFlag)),
  };
}
