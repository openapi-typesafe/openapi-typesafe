import { FLAG_RENAMES } from "../package-names.js";
import type { GraphCall } from "./graph-calls.js";

/**
 * The answer record of the net (docs/architecture/migrate-call-graph.md, "The answer record"): the
 * calls that the readers of the graph saw reach one body, by their `path:line`, each with the old
 * flags that were among the words they saw it pass.
 */

const WORD_END_RE = /[\s=]+/;

/** The old flags of the words of a call: alone, with a value, or inside a quoted word. */
export function oldFlagsIn(values: readonly string[]): readonly string[] {
  const names = new Set(values.flatMap((value) => value.split(WORD_END_RE)));
  return [...FLAG_RENAMES.keys()].filter((flag) => names.has(flag));
}

/** The words that a call was seen to pass, by position and by name. */
function wordsOf({ pieces, names, passed }: GraphCall): string[] {
  const set = [...(names?.variables?.values() ?? []), names?.anyVariable ?? []].flat();
  const written = [...pieces, ...set].flatMap((one) => (one.kind === "written" ? one.value : []));
  return [...written, ...(passed?.items ?? [])];
}

export class SeenFlags {
  private readonly places = new Map<string, Set<string>>();

  /** Keeps a call with the words it was seen to pass. */
  add(location: string, words: readonly string[]): void {
    const before = this.places.get(location) ?? [];
    this.places.set(location, new Set([...before, ...oldFlagsIn(words)]));
  }

  /** Keeps a call of the graph; one that a file only shows is no reading of it. */
  addCall(call: GraphCall): void {
    if (call.isShown !== true) {
      this.add(call.location, wordsOf(call));
    }
  }

  hasCall(location: string): boolean {
    return this.places.has(location);
  }

  /** Whether a call at a place was seen to pass every one of the flags. */
  hasFlags(location: string, flags: readonly string[]): boolean {
    return flags.every((flag) => this.places.get(location)?.has(flag) === true);
  }
}
