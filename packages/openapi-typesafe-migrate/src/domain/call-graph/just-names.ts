import { interpolationsOf } from "../just-expressions.js";
import {
  type ExpressionWords,
  expressionWords,
  filledWords,
  type NameFacts,
  passedWords,
  wholeExpression,
} from "../just-value-words.js";
import { splitFields } from "../shell-policy/caller-arguments.js";
import type { ShellWord } from "../shell-word-parts.js";
import {
  type ForwardPiece,
  isNamedSlot,
  type NamedSlot,
  type OwnWord,
  type Slot,
} from "./caller-slots.js";
import type { BodyKey } from "./graph-calls.js";
import { expressionNames, type JustFile, type JustRecipe } from "./just-file.js";
import type { OuterNames } from "./word-reading.js";

/**
 * The names that just fills in the shell texts of a recipe (just-calls.ts): its parameters, which
 * shadow the file's variables, in an interpolation (`{{flags}}`) or as an exported variable of
 * the shell (`$flags`), and what the file gives each where no call sets it.
 */

/** An interpolation of one name, or a shell variable, as a whole. */
const ONE_NAME_RE = /^\{\{[ \t]*([A-Za-z_][A-Za-z0-9_-]*)[ \t]*\}\}$/;
const SHELL_NAME_RE = /^\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})$/;
const SHELL_NAMES_RE = /\$\{?([A-Za-z_][A-Za-z0-9_]*)/g;
/** The words of a name the caller gives: none of its own. */
const GIVEN: ExpressionWords = { text: "", strings: [], isFlagRuledOut: false };

/** The names of a recipe and of its file, as its shells read them (above). */
export class JustNames {
  private readonly file: JustFile;
  private readonly recipe: JustRecipe | undefined;
  private defaults: ReadonlyMap<string, ExpressionWords> | undefined;

  constructor(file: JustFile, recipe: JustRecipe | undefined) {
    this.file = file;
    this.recipe = recipe;
  }

  /** The slot a name of just reads: a parameter before a variable of the file. */
  slotOf(name: string): NamedSlot | undefined {
    if (this.recipe?.parameters.has(name) === true) {
      return { kind: "parameter", name };
    }
    return this.file.isVariable(name) ? { kind: "variable", name } : undefined;
  }

  /** The body of the recipe's shells. */
  get body(): BodyKey | undefined {
    return this.recipe?.body;
  }

  /** The slots of the names an expression reads, and whether it is one name alone. */
  expressionSlots(written: string): { slots: readonly NamedSlot[]; isExact: boolean } {
    const names = expressionNames(written, wholeExpression(written));
    const isExact = names.length === 1 && names[0] === written.trim();
    return { slots: names.flatMap((name) => this.slotOf(name) ?? []), isExact };
  }

  /** The default of a parameter as one word; empty where it has none. */
  defaultText(name: string): string {
    const words = this.defaultWords.get(name);
    return words === undefined ? "" : passedWords(words).join(" ");
  }

  /** The names that one text of the recipe reads. */
  outerNames(text: string): OuterNames {
    const slotsIn = (written: string) => this.slotsIn(written);
    return { slotAt: (written) => this.slotAt(written), slotsIn, all: this.slotsIn(text) };
  }

  private slotAt(written: string): Slot | undefined {
    const inner = ONE_NAME_RE.exec(written)?.[1];
    if (inner !== undefined) {
      return this.slotOf(inner);
    }
    const match = SHELL_NAME_RE.exec(written);
    return this.exportedSlot(match?.[1] ?? match?.[2] ?? "");
  }

  private exportedSlot(name: string): NamedSlot | undefined {
    const isExported = this.file.isExported(name, this.recipe?.header);
    return isExported ? this.slotOf(name) : undefined;
  }

  private slotsIn(written: string): Slot[] {
    const inner = interpolationsOf(written).flatMap(({ start, end, literals }) =>
      expressionNames(written, { start: start + 2, end: end - 2, literals }).flatMap(
        (name) => this.slotOf(name) ?? [],
      ),
    );
    const shell = [...written.matchAll(SHELL_NAMES_RE)].flatMap(
      ([, name = ""]) => this.exportedSlot(name) ?? [],
    );
    return [...inner, ...shell];
  }

  /** What a name gives where no call sets it; undefined where only a call gives it. */
  private wordsOf(name: string): ExpressionWords | undefined {
    return this.recipe?.parameters.has(name) === true
      ? this.defaultWords.get(name)
      : this.file.wordsOf(name);
  }

  /** What the default of each parameter gives; each reads the earlier ones before the file's. */
  private get defaultWords(): ReadonlyMap<string, ExpressionWords> {
    const { file } = this;
    if (this.defaults === undefined) {
      const known = new Map<string, ExpressionWords>();
      this.defaults = known;
      const facts: NameFacts = {
        textOf: (name) => (known.has(name) ? known.get(name)?.text : file.facts.textOf(name)),
        isRuledOut: (name) => known.get(name)?.isFlagRuledOut ?? file.facts.isRuledOut(name),
      };
      for (const value of this.recipe?.header.defaults ?? []) {
        known.set(value.name, expressionWords(file.text, value, facts));
      }
    }
    return this.defaults;
  }

  /** What an expression of the recipe gives where no call sets the names it reads. */
  expressionWords(written: string): ExpressionWords {
    const value = wholeExpression(written);
    const names = expressionNames(written, value).filter((name) => this.slotOf(name));
    const own = new Map(names.map((name) => [name, this.wordsOf(name)] as const));
    const isGiven = names.length > 0 && [...own.values()].every((one) => one === undefined);
    // An expression of names that only a call gives (`{{quote(args)}}`) has no words of its own.
    if (isGiven && value.literals.length === 0) {
      return GIVEN;
    }
    return expressionWords(written, value, {
      textOf: (name) => (own.has(name) ? (own.get(name) ?? GIVEN).text : undefined),
      isRuledOut: (name) => own.get(name)?.isFlagRuledOut === true,
    });
  }

  /** The words an expansion gives where no call sets the names it reads (`ForwardPiece.own`). */
  readonly ownWords = (forward: ForwardPiece, word: ShellWord): readonly OwnWord[] => {
    const { slot, isOpen, isSplit } = forward;
    const isMixed = isOpen === true;
    if (!isMixed && !isNamedSlot(slot)) {
      return [];
    }
    const words = isMixed
      ? filledWords(word.value, (inner) => this.expressionWords(inner))
      : this.slotWords(slot as NamedSlot);
    const inner = interpolationsOf(word.value).map(({ start, end }) =>
      word.value.slice(start + 2, end - 2),
    );
    const [only = "", ...others] = inner;
    const fields = isSplit ? splitFields(words) : words;
    const name = isMixed ? "" : (slot as NamedSlot).name;
    return this.placedWords(others.length > 0 ? "" : only || name, fields);
  };

  /** The words of an expression, placed where the one name it reads is defined. */
  placedWords(written: string, words: readonly string[]): OwnWord[] {
    const names = new Set(
      expressionNames(written, wholeExpression(written)).filter((name) => this.slotOf(name)),
    );
    const [name] = names;
    const location = names.size === 1 && name !== undefined ? this.definedAt(name) : undefined;
    return words.map((value) => ({ value, location }));
  }

  /**
   * Where the text that a name gives is written: its value or default, through a value that is
   * only another name (`g := f`); undefined where the module does not give it one text.
   */
  definedAt(name: string): string | undefined {
    const { file, recipe } = this;
    const read = new Set([name]);
    let at: number | undefined;
    // A set grows while it is read, so this follows a chain of names, each once.
    for (const one of read) {
      const own = recipe?.header.defaults.find((found) => found.name === one);
      const isParameter = recipe?.parameters.has(one) === true;
      const value = isParameter ? own : file.valueOf(one);
      if (value === undefined) {
        break;
      }
      at = value.start;
      const [next, ...more] = expressionNames(file.text, value);
      if (next === undefined || more.length > 0 || value.literals.length > 0) {
        break;
      }
      read.add(next);
    }
    return at === undefined ? undefined : file.locate(at);
  }

  private slotWords({ name }: NamedSlot): string[] {
    const words = this.wordsOf(name);
    return words === undefined ? [] : passedWords(words);
  }
}
