import { OUTSIDE_VALUE, type ReachingSets } from "./file-variables.js";
import { ResolvedValues } from "./resolved-values.js";

/**
 * The value of a set that joins references with text (`FLAGS="${B0} ${B1} --redocly r.yaml"`):
 * each reference is replaced by the words of the sets of its name that reach the set, joined as
 * a use joins the values of the sets that reach it (reached-variables.ts). So the value holds
 * every word any of its values holds, which is all a reader of flags and folders decides by,
 * and no count of values or references changes the answer. A value with any other expansion,
 * a quote or an escape, or a reference to an open value, stays as written, which the readers
 * take as open. A value from outside the text is read as a use reads it (withOutside). Each set
 * is read once, however long the chain of references (resolved-values.ts); sets that read each
 * other in a loop hold the words that reach the loop, where each reference is whole words, and
 * stay as written otherwise, which is open.
 */

/** A reference to one name in a value: `$BASE` or `${BASE}`. */
const REFERENCE_RE = /\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})/g;
/** What a value with references may hold besides them: no other expansion, escape or quote. */
const OTHER_SPECIAL_RE = /[$`'\\]/;
const WORD_SEPARATOR = " ";

/**
 * The value a name has from outside the text at an offset, as a use there reads it: empty where
 * nothing outside sets it, undefined where it is open.
 */
export type OutsideValue = (name: string, offset: number) => string | undefined;

const BLANK_RE = /\s/;

/**
 * Whether each reference of a value stands as whole words (`$B`, `x ${B} y`), not glued to
 * other text: such values pass words round a loop, and never make new ones.
 */
export function referencesAreWords(text: string): boolean {
  return [...text.matchAll(REFERENCE_RE)].every((match) => {
    const before = text[match.index - 1];
    const after = text[match.index + match[0].length];
    return (
      (before === undefined || BLANK_RE.test(before)) &&
      (after === undefined || BLANK_RE.test(after))
    );
  });
}

/** A reference of a value: the name, and where it is in the text. */
interface Reference {
  readonly name: string;
  readonly start: number;
  readonly end: number;
}

/** The values of the sets of a text, by offset, read with their references replaced. */
export class JoinedValues {
  private readonly reaching: ReachingSets;
  private readonly valueAt: (offset: number) => string | undefined;
  private readonly outside: OutsideValue;
  private readonly nameAt: (offset: number) => string | undefined;
  private readonly resolved = new ResolvedValues<string>({
    dependencies: (offset) => this.dependencies(offset),
    compute: (offset, resolvedOf) => this.computedAt(offset, resolvedOf),
    cycles: {
      joinsWords: (offset) => referencesAreWords(this.valueAt(offset) ?? ""),
      empty: "",
      join: (values) => values.join(WORD_SEPARATOR),
    },
  });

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
  at(offset: number): string | undefined {
    return this.resolved.at(offset);
  }

  /** The references of a value that can be replaced, or undefined where it stays as written. */
  private references(offset: number): Reference[] | undefined {
    const text = this.valueAt(offset);
    // A value that another text left (a sourced file) is read by that text's reach.
    if (text === undefined || offset < 0 || !text.includes("$")) {
      return undefined;
    }
    if (OTHER_SPECIAL_RE.test(text.replace(REFERENCE_RE, ""))) {
      return undefined;
    }
    const found = [...text.matchAll(REFERENCE_RE)].map((match) => ({
      name: match[1] ?? match[2] ?? "",
      start: match.index,
      end: match.index + match[0].length,
    }));
    // A value that adds to its own name (`PATH=./bin:$PATH`) keeps it: its readers read the
    // sets before it (search-path.ts), and each set holding all before it would grow squared.
    return found.some(({ name }) => name === this.nameAt(offset)) ? undefined : found;
  }

  /** The text's own sets that the references of the set at `offset` read. */
  private ownSets(name: string, offset: number): number[] {
    const sets = this.reaching(name, offset) ?? [];
    return sets.filter((set) => set !== offset && set !== OUTSIDE_VALUE);
  }

  private dependencies(offset: number): number[] {
    const references = this.references(offset) ?? [];
    return references.flatMap(({ name }) => this.ownSets(name, offset));
  }

  /** The text with each reference replaced by the words its sets give, or as written. */
  private computedAt(offset: number, resolvedOf: (offset: number) => string | undefined) {
    const text = this.valueAt(offset);
    const references = this.references(offset);
    if (text === undefined || references === undefined) {
      return text;
    }
    let joined = "";
    let copied = 0;
    for (const { name, start, end } of references) {
      const sets = this.reaching(name, offset);
      const values = this.ownSets(name, offset).map(resolvedOf);
      if (sets?.includes(OUTSIDE_VALUE)) {
        values.push(this.outside(name, offset));
      }
      if (sets === undefined || values.some((one) => one === undefined || one.includes("$"))) {
        return text;
      }
      joined += `${text.slice(copied, start)}${values.join(WORD_SEPARATOR)}`;
      copied = end;
    }
    return `${joined}${text.slice(copied)}`;
  }
}
