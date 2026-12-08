import { OUTSIDE_VALUE } from "../file-variables.js";
import { expandedName } from "../reached-variables.js";
import { ResolvedValues } from "../resolved-values.js";
import type { LeftName } from "./prior-names.js";
import { type EndReach, SCRIPT_END } from "./variable-reach.js";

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

/** The sets of one name that a value reads. */
interface NameRead {
  readonly name: string;
  readonly sets: readonly number[];
}

type ValueOf = (offset: number) => readonly string[] | undefined;

/**
 * The values of a text's names, read by its own reach. Each set is read once, however long the
 * chain of sets that name others (resolved-values.ts); a loop of them is open.
 */
export class TextValues {
  private readonly reach: EndReach;
  private readonly valueAt: (offset: number) => string | undefined;
  /** The name of each set met so far: the one whose reach gave it. */
  private readonly names = new Map<number, string>();
  private readonly resolved = new ResolvedValues<readonly string[]>({
    dependencies: (offset) => this.dependencies(offset),
    compute: (offset, resolvedOf) => this.textsOf(offset, resolvedOf),
  });

  constructor(reach: EndReach, valueAt: (offset: number) => string | undefined) {
    this.reach = reach;
    this.valueAt = valueAt;
  }

  /** A name as the sets that reach the text's end leave it; nothing where they say nothing. */
  nameAtEnd(name: string): LeftName | undefined {
    const sets = this.reach.reach(name, SCRIPT_END);
    const own = sets?.filter((offset) => offset !== OUTSIDE_VALUE) ?? [];
    this.named({ name, sets: own });
    const values = gathered(own, (offset) => this.resolved.at(offset));
    const isWhole = sets !== undefined && own.length === sets.length;
    if (sets === undefined || values === undefined) {
      return { name, values: undefined, isWhole: false };
    }
    return isWhole || own.length > 0 ? { name, values, isWhole } : undefined;
  }

  private named(read: NameRead): readonly number[] {
    for (const offset of read.sets) {
      this.names.set(offset, read.name);
    }
    return read.sets;
  }

  /** The sets of `name` that reach `offset`, or undefined where one is from outside. */
  private innerSets(name: string, offset: number): readonly number[] | undefined {
    const inner = this.reach.reach(name, offset);
    return inner === undefined || inner.includes(OUTSIDE_VALUE) ? undefined : inner;
  }

  /** The sets of other names, or of its own before it, that the set at `offset` reads. */
  private reads(offset: number): NameRead[] {
    const name = this.names.get(offset) ?? "";
    const text = this.valueAt(offset);
    if (text === undefined || offset < 0) {
      return [];
    }
    if (expandsName(name, text)) {
      const own = this.reach.reach(name, offset) ?? [];
      return [{ name, sets: own.filter((set) => set !== OUTSIDE_VALUE && set !== offset) }];
    }
    const target = expandedName(text.trim());
    const names = target === undefined ? referencedNames(text) : [target];
    return names.flatMap((one) => {
      const sets = this.innerSets(one, offset);
      return sets === undefined ? [] : [{ name: one, sets }];
    });
  }

  private dependencies(offset: number): readonly number[] {
    return this.reads(offset).flatMap((read) => this.named(read));
  }

  /** The texts one set gives: its own, or those of the one name it is. */
  private textsOf(offset: number, resolvedOf: ValueOf): readonly string[] | undefined {
    const name = this.names.get(offset) ?? "";
    const text = this.valueAt(offset);
    // A value that another text left is read already, by that text's reach.
    if (text === undefined || offset < 0) {
      return text === undefined ? undefined : [text];
    }
    if (expandsName(name, text)) {
      return this.withEarlier(name, text, offset, resolvedOf);
    }
    const target = expandedName(text.trim());
    if (target === undefined) {
      return this.joinedTexts(text, offset, resolvedOf);
    }
    const inner = this.innerSets(target, offset);
    return inner === undefined ? undefined : gathered(inner, resolvedOf);
  }

  /**
   * The text of a value that joins references with text (`"${BASE} --redocly r.yaml"`): each
   * reference replaced by the plain texts its name has where the value is set, joined as a use
   * joins the values of the sets that reach it (joined-values.ts), so it holds every word any of
   * its values holds and no count changes the answer; undefined where one is open or holds other
   * text. Plain text has no reference.
   */
  private joinedTexts(text: string, offset: number, resolvedOf: ValueOf): string[] | undefined {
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
      const inner = this.innerSets(reference[1] ?? reference[2] ?? "", offset);
      const values = inner === undefined ? undefined : gathered(inner, resolvedOf);
      if (values?.every((one) => PLAIN_TEXT_RE.test(one)) !== true) {
        return undefined;
      }
      const words = [...new Set(values)].join(WORD_SEPARATOR);
      joined += `${text.slice(copied, reference.index)}${words}`;
      copied = reference.index + reference[0].length;
    }
    return [`${joined}${text.slice(copied)}`];
  }

  /**
   * The texts of a set that expands its own name (`PATH=./bin:$PATH`): its text, beside the
   * texts of the sets of the name that reach it, which stay in the value; the value before the
   * text stays as its text writes it. Open past MAX_EARLIER_TEXTS texts.
   */
  private withEarlier(name: string, text: string, offset: number, resolvedOf: ValueOf) {
    const inner = this.reach.reach(name, offset);
    const own = inner?.filter((set) => set !== OUTSIDE_VALUE && set !== offset);
    const earlier = own === undefined ? undefined : gathered(own, resolvedOf);
    const texts = earlier === undefined ? undefined : [...new Set([text, ...earlier])];
    return texts !== undefined && texts.length <= MAX_EARLIER_TEXTS ? texts : undefined;
  }
}

/** The names a value refers to. */
const referencedNames = (text: string): string[] =>
  [...text.matchAll(REFERENCE_RE)].map((reference) => reference[1] ?? reference[2] ?? "");

/** The texts of sets, joined; undefined where one is not known. */
function gathered(sets: readonly number[], resolvedOf: ValueOf): string[] | undefined {
  const texts: string[] = [];
  for (const offset of sets) {
    const values = resolvedOf(offset);
    if (values === undefined) {
      return undefined;
    }
    texts.push(...values);
  }
  return texts;
}
