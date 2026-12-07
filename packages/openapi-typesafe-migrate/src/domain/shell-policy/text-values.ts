import { OUTSIDE_VALUE } from "../file-variables.js";
import { expandedName } from "../reached-variables.js";
import type { LeftName } from "./prior-names.js";
import { type EndReach, SCRIPT_END } from "./variable-reach.js";

/**
 * How deep a value that is one other name (`FLAGS=${BASE}`) is followed to the values that
 * name has there; a deeper chain is open.
 */
const MAX_REFERENCE_DEPTH = 16;

/** The values of a text's names, read by its own reach. */
export class TextValues {
  private readonly reach: EndReach;
  private readonly valueAt: (offset: number) => string | undefined;

  constructor(reach: EndReach, valueAt: (offset: number) => string | undefined) {
    this.reach = reach;
    this.valueAt = valueAt;
  }

  /** A name as the sets that reach the text's end leave it; nothing where they say nothing. */
  nameAtEnd(name: string): LeftName | undefined {
    const sets = this.reach.reach(name, SCRIPT_END);
    const own = sets?.filter((offset) => offset !== OUTSIDE_VALUE) ?? [];
    const values = this.texts(own, 0);
    const isWhole = sets !== undefined && own.length === sets.length;
    if (sets === undefined || values === undefined) {
      return { name, values: undefined, isWhole: false };
    }
    return isWhole || own.length > 0 ? { name, values, isWhole } : undefined;
  }

  /**
   * The value texts of sets, a value that is one other name (`${BASE}`) replaced by the texts
   * of the sets of that name that reach it in the text; undefined where one is not known there.
   */
  private texts(sets: readonly number[], depth: number): string[] | undefined {
    const texts: string[] = [];
    for (const offset of sets) {
      const values = this.textsOf(offset, depth);
      if (values === undefined) {
        return undefined;
      }
      texts.push(...values);
    }
    return texts;
  }

  /** The texts one set gives: its own, or those of the one name it is. */
  private textsOf(offset: number, depth: number): readonly string[] | undefined {
    const text = this.valueAt(offset);
    const target = text === undefined ? undefined : expandedName(text.trim());
    // A value that another text left is read already, by that text's reach.
    if (text === undefined || target === undefined || offset < 0) {
      return text === undefined ? undefined : [text];
    }
    const inner = depth < MAX_REFERENCE_DEPTH ? this.reach.reach(target, offset) : undefined;
    return inner === undefined || inner.includes(OUTSIDE_VALUE)
      ? undefined
      : this.texts(inner, depth + 1);
  }
}
