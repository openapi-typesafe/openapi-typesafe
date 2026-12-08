import { OUTSIDE_VALUE, type ReachingSets } from "./file-variables.js";

/**
 * The value of a set that joins references with text (`FLAGS="${B0} ${B1} --redocly r.yaml"`):
 * each reference is replaced by the words of the sets of its name that reach the set, joined as
 * a use joins the values of the sets that reach it (reached-variables.ts). So the value holds
 * every word any of its values holds, which is all a reader of flags and folders decides by,
 * and no count of values or references changes the answer. A value with any other expansion,
 * a quote or an escape, or a reference to an open value, stays as written, which the readers
 * take as open. A value from outside the text is read as a use reads it (withOutside). A
 * reference is followed 16 deep, as a sourced file's values are (text-values.ts); deeper it
 * stays as written, which is open: a step, never a rename or a block (ADR-048).
 */

/** A reference to one name in a value: `$BASE` or `${BASE}`. */
const REFERENCE_RE = /\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})/g;
/** What a value with references may hold besides them: no other expansion, escape or quote. */
const OTHER_SPECIAL_RE = /[$`'\\]/;
const MAX_REFERENCE_DEPTH = 16;
const WORD_SEPARATOR = " ";

/**
 * The value a name has from outside the text at an offset, as a use there reads it: empty where
 * nothing outside sets it, undefined where it is open.
 */
export type OutsideValue = (name: string, offset: number) => string | undefined;

/** The values of the sets of a text, by offset, read with their references replaced. */
export class JoinedValues {
  private readonly reaching: ReachingSets;
  private readonly valueAt: (offset: number) => string | undefined;
  private readonly outside: OutsideValue;
  private readonly nameAt: (offset: number) => string | undefined;
  private readonly resolved = new Map<number, string | undefined>();

  constructor(
    reaching: ReachingSets,
    valueAt: (offset: number) => string | undefined,
    outside: OutsideValue,
    nameAt: (offset: number) => string | undefined,
  ) {
    this.reaching = reaching;
    this.valueAt = valueAt;
    this.outside = outside;
    this.nameAt = nameAt;
  }

  /** The value of the set at `offset`, its references replaced where all are known. */
  at(offset: number, depth = 0): string | undefined {
    if (this.resolved.has(offset)) {
      return this.resolved.get(offset);
    }
    const text = this.valueAt(offset);
    // A value that another text left (a sourced file) is read by that text's reach.
    const value =
      text === undefined || offset < 0 || !text.includes("$")
        ? text
        : (this.joined(text, offset, depth) ?? text);
    this.resolved.set(offset, value);
    return value;
  }

  /** The text with each reference replaced by the words its sets give, or undefined. */
  private joined(text: string, offset: number, depth: number): string | undefined {
    if (depth >= MAX_REFERENCE_DEPTH || OTHER_SPECIAL_RE.test(text.replace(REFERENCE_RE, ""))) {
      return undefined;
    }
    let joined = "";
    let copied = 0;
    for (const reference of text.matchAll(REFERENCE_RE)) {
      const name = reference[1] ?? reference[2] ?? "";
      // A value that adds to its own name (`PATH=./bin:$PATH`) keeps it: its readers read the
      // sets before it (search-path.ts), and each set holding all before it would grow squared.
      if (name === this.nameAt(offset)) {
        return undefined;
      }
      const sets = this.reaching(name, offset);
      const own = sets?.filter((set) => set !== offset && set !== OUTSIDE_VALUE) ?? [];
      const values = own.map((set) => this.at(set, depth + 1));
      if (sets?.includes(OUTSIDE_VALUE)) {
        values.push(this.outside(name, offset));
      }
      if (
        sets === undefined ||
        values.some((value) => value === undefined || value.includes("$"))
      ) {
        return undefined;
      }
      joined += `${text.slice(copied, reference.index)}${values.join(WORD_SEPARATOR)}`;
      copied = reference.index + reference[0].length;
    }
    return `${joined}${text.slice(copied)}`;
  }
}
