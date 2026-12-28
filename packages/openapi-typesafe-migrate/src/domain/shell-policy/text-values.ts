import { OUTSIDE_VALUE } from "../file-variables.js";
import { referencesAreWords } from "../joined-values.js";
import { appendAll } from "../list-append.js";
import { namesOriginalPackage } from "../package-names.js";
import { expandedName } from "../reached-variables.js";
import { ResolvedValues } from "../resolved-values.js";
import type { LeftName } from "./prior-names.js";
import type { ProgramSite } from "./search-path.js";
import { valueClass } from "./value-classes.js";
import { type EndReach, SCRIPT_END } from "./variable-reach.js";

const NAME_CHARACTER = /[A-Za-z0-9_]/;
/** A reference to one name in a value: `$BASE` or `${BASE}`. */
const REFERENCE_RE = /\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})/g;
/** What a value with references may hold besides them: no other expansion, escape or quote. */
const OTHER_SPECIAL_RE = /[`'\\]/;
/** A text that a reference gives, which reads the same inside double quotes as outside. */
const PLAIN_TEXT_RE = /^[A-Za-z0-9_.,:=/@%+ -]*$/;
const WORD_SEPARATOR = " ";
const PATH_NAME = "PATH";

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

/** The one end of a text that only runs to its end. */
export const TEXT_END: readonly number[] = [SCRIPT_END];

/** The sets of a name that reach any of `ends`, or undefined where the run gives one. */
function setsAtEnds(reach: EndReach, name: string, ends: readonly number[]) {
  const found = new Set<number>();
  for (const end of ends) {
    const sets = reach.reach(name, end);
    if (sets === undefined) {
      return undefined;
    }
    for (const set of sets) {
      found.add(set);
    }
  }
  return [...found];
}

/**
 * The values of a text's names, read by its own reach. Each set is read once, however long the
 * chain of sets that name others (resolved-values.ts); a loop of them is open.
 */
export class TextValues {
  private readonly reach: EndReach;
  private readonly valueAt: (offset: number) => string | undefined;
  /** Where the text runs, which the class of a PATH value depends on (value-classes.ts). */
  private readonly site: ProgramSite;
  /** The name of each set met so far: the one whose reach gave it. */
  private readonly names = new Map<number, string>();
  private readonly resolved = new ResolvedValues<readonly string[]>({
    dependencies: (offset) => this.dependencies(offset),
    compute: (offset, resolvedOf) => this.textsOf(offset, resolvedOf),
    cycles: {
      joinsWords: (offset) => this.joinsWords(offset),
      empty: [],
      join: (values) => [...new Set(values.flat())],
    },
  });

  constructor(reach: EndReach, valueAt: (offset: number) => string | undefined, site: ProgramSite) {
    this.reach = reach;
    this.valueAt = valueAt;
    this.site = site;
  }

  /**
   * A name as the sets that reach the text's ends leave it (its end, or each `return` of a
   * sourced file); nothing where they say nothing.
   */
  nameAtEnd(name: string, ends: readonly number[] = TEXT_END): LeftName | undefined {
    const sets = setsAtEnds(this.reach, name, ends);
    const own = sets?.filter((offset) => offset !== OUTSIDE_VALUE) ?? [];
    this.named({ name, sets: own });
    const values = gathered(own, (offset) => this.resolved.at(offset));
    const isWhole = sets !== undefined && own.length === sets.length;
    if (sets === undefined || values === undefined) {
      return { name, values: undefined, isWhole: false };
    }
    // The values of several sets (the text's own, and those the earlier texts left) are read by
    // class as one set's are: the texts a name leaves stay few however many texts set it.
    const kept = this.byClass(name, values);
    return isWhole || own.length > 0 ? { name, values: kept, isWhole } : undefined;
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

  /** Whether the set's text keeps the texts it reads whole (resolved-values.ts `CycleJoin`). */
  private joinsWords(offset: number): boolean {
    const text = this.valueAt(offset) ?? "";
    return expandsName(this.names.get(offset) ?? "", text) || referencesAreWords(text);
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
   * text stays as its text writes it. For PATH the first text of each class stands for the
   * others (`byClass`): a chain of any length keeps a few texts, and decides as all would.
   */
  private withEarlier(name: string, text: string, offset: number, resolvedOf: ValueOf) {
    const inner = this.reach.reach(name, offset);
    const own = inner?.filter((set) => set !== OUTSIDE_VALUE && set !== offset);
    const earlier = own === undefined ? undefined : gathered(own, resolvedOf);
    if (earlier === undefined) {
      return undefined;
    }
    return this.byClass(name, [text, ...earlier]);
  }

  /**
   * The texts that stand for a name's texts: the first of each class. The readers of a value
   * decide by its class (value-classes.ts: open, an old flag, the flags it spells glued, for PATH
   * a folder that may hold a wrapper); a program word reads which program the text runs too, so
   * for any other name the class holds its first word and whether it names the old package. So a
   * chain of sets that each add to the name (`FLAGS="$FLAGS --a"`) keeps a few texts, not one per
   * set, and decides as all would.
   */
  private byClass(name: string, texts: readonly string[]): string[] {
    const firsts = new Map<string, string>();
    for (const one of texts) {
      const program = name === PATH_NAME ? "" : programKey(one);
      const key = `${valueClass(name, one, this.site)}${CLASS_SEPARATOR}${program}`;
      firsts.set(key, firsts.get(key) ?? one);
    }
    return [...firsts.values()];
  }
}

const CLASS_SEPARATOR = "\n";
const BLANKS_RE = /\s+/;

/** The program a value runs as a program word: its first word, and if it names the old package. */
function programKey(text: string): string {
  const [first = ""] = text.trimStart().split(BLANKS_RE, 1);
  return `${namesOriginalPackage(text) ? 1 : 0}${first}`;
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
    appendAll(texts, values);
  }
  return texts;
}
