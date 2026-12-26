import { type PassedFlags, passedFlags } from "./shell-policy/caller-arguments.js";

/**
 * The old flags that the arguments of each `$(call …)` of a text pass, read for all calls of
 * the text at once: a call's arguments hold the calls nested in them, so reading each call's
 * text alone costs the square of a nest's depth.
 */

/** A run of text between the separators of a call's fields: a comma or a default IFS blank. */
const FIELD_RE = /[^, \t\n]+/g;
/** A word that marks the passed words as open, as a word with an expansion does. */
const OPEN_MARK = "$";
const CLOSERS: Readonly<Record<string, string>> = { "(": ")", "{": "}" };

/** The first index of a sorted list whose value is at least `value`. */
function lowerBound(sorted: readonly number[], value: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] as number) < value) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/**
 * Where an argument text that starts at `from` ends: before the first closer that its opener
 * kind brings below the depth at `from`, or at the end of the text (make-call-sites.ts).
 */
export class ArgumentEnds {
  private readonly depthBefore: number[] = [0];
  private readonly placesOfDepth = new Map<number, number[]>([[0, [0]]]);

  constructor(text: string, opener: string) {
    const closer = CLOSERS[opener] ?? ")";
    let depth = 0;
    for (let at = 0; at < text.length; at += 1) {
      const character = text[at];
      depth += character === opener ? 1 : character === closer ? -1 : 0;
      this.depthBefore.push(depth);
      const places = this.placesOfDepth.get(depth) ?? [];
      places.push(at + 1);
      this.placesOfDepth.set(depth, places);
    }
  }

  /** The end of the arguments that start at `from` (above). */
  endFrom(from: number): number {
    const places = this.placesOfDepth.get((this.depthBefore[from] ?? 0) - 1) ?? [];
    const after = places[lowerBound(places, from + 1)];
    return after === undefined ? this.depthBefore.length - 1 : after - 1;
  }
}

/** The fields of a text, with the flag fields and the count of open fields before each. */
export class CallFields {
  private readonly text: string;
  private readonly starts: number[] = [];
  private readonly ends: number[] = [];
  private readonly openBefore: number[] = [0];
  /** The indices of the fields that are old flags, in order. */
  private readonly flagFields: number[] = [];

  constructor(text: string) {
    this.text = text;
    for (const match of text.matchAll(FIELD_RE)) {
      const passed = passedFlags([match[0]]);
      if (passed.items.length > 0) {
        this.flagFields.push(this.starts.length);
      }
      this.starts.push(match.index);
      this.ends.push(match.index + match[0].length);
      this.openBefore.push((this.openBefore.at(-1) ?? 0) + (passed.kind === "open" ? 1 : 0));
    }
  }

  /**
   * What the arguments from `from` to `end` pass, as `passedFlags` reads their fields: the
   * fields inside, and the one that `end` cuts, which ends there in the arguments' own text.
   */
  passedIn(from: number, end: number): PassedFlags {
    const first = lowerBound(this.starts, from);
    const past = lowerBound(this.ends, end + 1);
    const flags = this.flagFields.slice(
      lowerBound(this.flagFields, first),
      lowerBound(this.flagFields, past),
    );
    const words = flags.map((field) => this.fieldText(field));
    const cutStart = this.starts[past];
    if (cutStart !== undefined && cutStart >= from && cutStart < end) {
      words.push(this.text.slice(cutStart, end));
    }
    if ((this.openBefore[past] ?? 0) > (this.openBefore[first] ?? 0)) {
      words.push(OPEN_MARK);
    }
    return passedFlags(words);
  }

  private fieldText(field: number): string {
    return this.text.slice(this.starts[field], this.ends[field]);
  }
}
