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
/** A reference to one name in a value: `$BASE` or `${BASE}`. */
const REFERENCE_RE = /\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})/g;
/** What a value with references may hold besides them: no other expansion, escape or quote. */
const OTHER_SPECIAL_RE = /[`'\\]/;
/** A text that a reference gives, which reads the same inside double quotes as outside. */
const PLAIN_TEXT_RE = /^[A-Za-z0-9_.,:=/@%+ -]*$/;
const WORD_SEPARATOR = " ";
/**
 * How many distinct texts a name that each text adds to (`export PATH="$PWD/d:$PATH"` in each
 * CI script item) keeps. Each text holds every folder before it, so the texts and the PATH
 * searches over them grow with the square of the chain (ADR-048); past the bound the value is
 * open, which gives a step (an open search), never a rename or a block.
 */
const MAX_EARLIER_TEXTS = 16;

/**
 * Whether a text may expand a name (`$PATH`, `${PATH}`): a value that expands the name it is set
 * to (`PATH=./bin:$PATH`) keeps the value before it. A `$` in single quotes counts too: it keeps
 * more values, and more uses, which is safe.
 */
export function expandsName(name: string, text: string): boolean {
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
    if (expandsName(name, text)) {
      return this.withEarlier(name, text, offset, depth);
    }
    const target = expandedName(text.trim());
    if (target === undefined) {
      return this.joinedTexts(text, offset, depth);
    }
    const inner = depth < MAX_REFERENCE_DEPTH ? this.reach.reach(target, offset) : undefined;
    return inner === undefined || inner.includes(OUTSIDE_VALUE)
      ? undefined
      : this.texts(target, inner, depth + 1);
  }

  /**
   * The text of a value that joins references with text (`"${BASE} --redocly r.yaml"`): each
   * reference replaced by the plain texts its name has where the value is set, joined as a use
   * joins the values of the sets that reach it (joined-values.ts), so it holds every word any of
   * its values holds and no count changes the answer; undefined where one is open or holds other
   * text. Plain text has no reference.
   */
  private joinedTexts(text: string, offset: number, depth: number): string[] | undefined {
    const references = [...text.matchAll(REFERENCE_RE)];
    if (references.length === 0) {
      return [text];
    }
    const rest = text.replace(REFERENCE_RE, "");
    if (rest.includes("$") || OTHER_SPECIAL_RE.test(rest)) {
      return undefined;
    }
    let joined = "";
    let copied = 0;
    for (const reference of references) {
      const values = this.plainTextsOf(reference[1] ?? reference[2] ?? "", offset, depth);
      if (values === undefined) {
        return undefined;
      }
      const words = [...new Set(values)].join(WORD_SEPARATOR);
      joined += `${text.slice(copied, reference.index)}${words}`;
      copied = reference.index + reference[0].length;
    }
    return [`${joined}${text.slice(copied)}`];
  }

  /** The plain texts of a name where a value that refers to it is set, or undefined. */
  private plainTextsOf(name: string, offset: number, depth: number): string[] | undefined {
    const inner = depth < MAX_REFERENCE_DEPTH ? this.reach.reach(name, offset) : undefined;
    const texts =
      inner === undefined || inner.includes(OUTSIDE_VALUE)
        ? undefined
        : this.texts(name, inner, depth + 1);
    return texts?.every((one) => PLAIN_TEXT_RE.test(one)) === true ? texts : undefined;
  }

  /**
   * The texts of a set that expands its own name (`PATH=./bin:$PATH`): its text, beside the
   * texts of the sets of the name that reach it, which stay in the value; the value before the
   * text stays as its text writes it. Open past the depth or past MAX_EARLIER_TEXTS texts.
   */
  private withEarlier(name: string, text: string, offset: number, depth: number) {
    const inner = depth < MAX_REFERENCE_DEPTH ? this.reach.reach(name, offset) : undefined;
    const own = inner?.filter((set) => set !== OUTSIDE_VALUE && set !== offset);
    const earlier = own === undefined ? undefined : this.texts(name, own, depth + 1);
    const texts = earlier === undefined ? undefined : [...new Set([text, ...earlier])];
    return texts !== undefined && texts.length <= MAX_EARLIER_TEXTS ? texts : undefined;
  }
}
