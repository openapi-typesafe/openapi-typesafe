import { FLAG_RENAMES } from "../package-names.js";
import { type CallPlace, CallPlaces, type WrittenPlace } from "./call-places.js";
import type { GraphCall } from "./graph-calls.js";

/**
 * The answer record of the net (docs/architecture/migrate-call-graph.md, "The answer record"): the
 * calls that the readers of the graph saw reach one body, by their place, each with the old flags
 * that were among the words they saw it pass.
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
  private readonly places = new CallPlaces<ReadonlySet<string>>();

  /** Keeps a call with the words it was seen to pass. */
  add(place: CallPlace, words: readonly string[]): void {
    this.places.add(place, new Set(oldFlagsIn(words)));
  }

  /** Keeps a call of the graph; one that a file only shows is no reading of it. */
  addCall(call: GraphCall): void {
    if (call.isShown !== true) {
      this.add(call, wordsOf(call));
    }
  }

  /** The old flags of each call at a place. */
  flagsAt(place: WrittenPlace): readonly ReadonlySet<string>[] {
    return this.places.at(place);
  }
}
