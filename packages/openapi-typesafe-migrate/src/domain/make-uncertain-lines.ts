import type { UnreadCall } from "./make-expansions.js";
import type { TextRange } from "./make-line-text.js";
import { namesOriginalPackage } from "./package-names.js";

/**
 * The words of the uncertain lines of a Makefile (make-lines.ts `uncertain`): lines whose role
 * make decides from what the tool does not know, or on which make stops. Each word that names an
 * old package is reported where the Source writes it, as text the tool does not read, so such a
 * line is never silent and never edited.
 */

const WORD_RE = /[^\s]+/g;

/** The words of `ranges` of `text` that name an old package, each once, in order. */
export function uncertainWords(text: string, ranges: readonly TextRange[]): UnreadCall[] {
  const seen = new Set<number>();
  return ranges.flatMap(({ start, end }) =>
    [...text.slice(start, end).matchAll(WORD_RE)].flatMap((match): UnreadCall[] => {
      const at = start + match.index;
      if (seen.has(at) || !namesOriginalPackage(match[0])) {
        return [];
      }
      seen.add(at);
      return [{ written: match[0], start: at }];
    }),
  );
}
