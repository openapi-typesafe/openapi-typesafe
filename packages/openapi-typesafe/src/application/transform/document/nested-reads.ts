/**
 * Reads of the final types that lead to other reads (a place to the places its parts name, a
 * choice to the choices of its bases), each done once: a read met again while it runs is a cycle,
 * and reads nest at most `MAX_READ_DEPTH` deep, so a deep `allOf` chain never runs out of stack.
 */

/**
 * How deep reads may nest. A read cut there gives an answer that is right whatever the types
 * hold (both forms, `null` added), so the cut changes how a value prints, never which it admits.
 */
const MAX_READ_DEPTH = 200;

/** What a read gives where it meets itself (`cycle`) and where reads nest too deep (`cut`). */
export interface ReadFallbacks<T> {
  readonly cycle: T;
  readonly cut: T;
}

export class NestedReads {
  private readonly answers = new Map<unknown, unknown>();
  private readonly reading = new Set<unknown>();
  private depth = 0;

  /** The answer of `read` for `key`, read once. */
  once<T>(key: unknown, read: () => T, fallbacks: ReadFallbacks<T>): T {
    if (this.answers.has(key)) {
      return this.answers.get(key) as T;
    }
    if (this.reading.has(key)) {
      return fallbacks.cycle;
    }
    if (this.depth >= MAX_READ_DEPTH) {
      return fallbacks.cut;
    }
    this.depth += 1;
    this.reading.add(key);
    try {
      const answer = read();
      this.answers.set(key, answer);
      return answer;
    } finally {
      this.reading.delete(key);
      this.depth -= 1;
    }
  }
}
