const WORD_RE = /[\p{L}\p{N}_]+/gu;

/**
 * How often each word stands in a text, its strings and comments too. A reader that proves what
 * some places of a name do compares their number with this: one more place may do anything.
 */
export function wordCounts(text: string): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const [word] of text.matchAll(WORD_RE)) {
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return counts;
}
