import { OUTSIDE_VALUE } from "../file-variables.js";
import { expandedName } from "../reached-variables.js";
import type { LeftName } from "./prior-names.js";
import { type EndReach, SCRIPT_END } from "./variable-reach.js";

/**
 * How deep a value that is one other name (`FLAGS=${BASE}`) is followed to the values that
 * name has there; a deeper chain is open.
 */
const MAX_REFERENCE_DEPTH = 16;
const NAME_CHARACTER = /[A-Za-z0-9_]/;

/**
 * Whether a value text may expand the name it is set to (`PATH=./bin:$PATH`), so the value
 * before it stays in it. A `$` in single quotes counts too: it keeps more values, which is safe.
 */
function expandsOwnName(name: string, text: string): boolean {
  for (let at = text.indexOf("$"); at >= 0; at = text.indexOf("$", at + 1)) {
    const start = text[at + 1] === "{" ? at + 2 : at + 1;
    if (text.startsWith(name, start) && !NAME_CHARACTER.test(text[start + name.length] ?? "")) {
      return true;
    }
  }
  return false;
}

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
    const values = this.texts(name, own, 0);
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
  private texts(name: string, sets: readonly number[], depth: number): string[] | undefined {
    const texts: string[] = [];
    for (const offset of sets) {
      const values = this.textsOf(name, offset, depth);
      if (values === undefined) {
        return undefined;
      }
      texts.push(...values);
    }
    return texts;
  }

  /** The texts one set of `name` gives: its own, or those of the one name it is. */
  private textsOf(name: string, offset: number, depth: number): readonly string[] | undefined {
    const text = this.valueAt(offset);
    // A value that another text left is read already, by that text's reach.
    if (text === undefined || offset < 0) {
      return text === undefined ? undefined : [text];
    }
    if (expandsOwnName(name, text)) {
      return this.withEarlier(name, text, offset, depth);
    }
    const target = expandedName(text.trim());
    if (target === undefined) {
      return [text];
    }
    const inner = depth < MAX_REFERENCE_DEPTH ? this.reach.reach(target, offset) : undefined;
    return inner === undefined || inner.includes(OUTSIDE_VALUE)
      ? undefined
      : this.texts(target, inner, depth + 1);
  }

  /**
   * The texts of a set that expands its own name (`PATH=./bin:$PATH`): its text, beside the
   * texts of the sets of the name that reach it, which stay in the value; the value before the
   * text stays as its text writes it. Open past the depth or the count of texts kept.
   */
  private withEarlier(name: string, text: string, offset: number, depth: number) {
    const inner = depth < MAX_REFERENCE_DEPTH ? this.reach.reach(name, offset) : undefined;
    const own = inner?.filter((set) => set !== OUTSIDE_VALUE && set !== offset);
    const earlier = own === undefined ? undefined : this.texts(name, own, depth + 1);
    const texts = earlier === undefined ? undefined : [text, ...earlier];
    return texts !== undefined && texts.length <= MAX_REFERENCE_DEPTH ? texts : undefined;
  }
}
