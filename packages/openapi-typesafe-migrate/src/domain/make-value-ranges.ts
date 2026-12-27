import { LAUNCHERS } from "./command-launchers.js";
import type { VariableProgramUse } from "./file-variables.js";
import { calledTemplate, withCallArguments } from "./make-call-templates.js";
import { isOpenChain, type MakeChain } from "./make-chains.js";
import type { MakeAssignment } from "./make-line-types.js";
import { lookupAt, lookupKeyAt, type MakeReading } from "./make-programs.js";
import { valueWords } from "./make-value-choices.js";
import { strippedText } from "./make-value-texts.js";
import { GENERATOR_COMMAND, namesOriginalPackage } from "./package-names.js";
import { ResolvedValues } from "./resolved-values.js";
import { SHELLS } from "./shell-scripts.js";
import type { Span } from "./source/span.js";

/**
 * The text make pastes for a variable where a place is: the ranges of each value it may have, and
 * the text of a word or value whose references the tool knows (make-variables.ts).
 */

/** The ranges of each value a variable may have where `offset` is, or undefined (above). */
export function valueAlternatives(reading: MakeReading, name: string, offset: number) {
  const alternatives = lookupAt(reading, offset)(name).map((chain) => chainRanges(reading, chain));
  return alternatives.length === 0 || alternatives.includes(undefined)
    ? undefined
    : (alternatives as Span[][]);
}

/** The ranges of the value of one chain of assignments, or undefined when not known. */
export function chainRanges(reading: MakeReading, chain: MakeChain): Span[] | undefined {
  const ranges: Span[] = [];
  for (const segment of chain.segments) {
    const assignment = segment.kind === "piece" ? reading.assignments[segment.index] : undefined;
    if (
      assignment === undefined ||
      assignment.isEvaluated ||
      assignment.operator === SHELL_ASSIGNMENT
    ) {
      return undefined;
    }
    ranges.push({ start: valueTextStart(reading.text, assignment), end: assignment.valueEnd });
  }
  return ranges;
}

/** Where the text of a value starts: make drops the blanks after the operator. */
function valueTextStart(text: string, { valueStart, valueEnd }: MakeAssignment): number {
  let start = valueStart;
  while (start < valueEnd && (text[start] === " " || text[start] === "\t")) {
    start += 1;
  }
  return start;
}

/** The operator whose value is the output of a shell command, not text make pastes. */
const SHELL_ASSIGNMENT = "!=";
const REFERENCE_MARK = "$";
/** The operator of a value make expands where it is used, not where it is set. */
const RECURSIVE_ASSIGNMENT = "=";
/** A value with a reference or a blank, which this reading leaves to the run. */
const UNREAD_VALUE_RE = /[$\s]/;
const BLANKS_RE = /\s+/;

/** The plain value of a name at a place, and where make expands the references it holds. */
interface NameValue {
  readonly value: string;
  /** Where the value's references are read, or undefined where it holds none the tool reads. */
  readonly expandAt: number | undefined;
}

/** The names a text references, `$(strip …)` read inside (make-value-texts.ts `strippedText`). */
function referencedNames(written: string): string[] {
  const names: string[] = [];
  strippedText(written, (name) => {
    names.push(name);
    return "";
  });
  return names;
}

/**
 * The known texts of references, each read once by its name and place, bottom-up on a stack of
 * its own (resolved-values.ts), so a chain of references (`V2 = $(V1)`, `V1 := $(V0)`) of any
 * length is read whole at the cost of its length; a reference that reaches itself is not known.
 */
export class KnownTexts {
  readonly reading: MakeReading;
  private readonly keys = new Map<string, number>();
  private readonly places: { readonly name: string; readonly offset: number }[] = [];
  private readonly values = new Map<number, NameValue | undefined>();
  private readonly resolved = new ResolvedValues<string>({
    dependencies: (key) => this.dependencies(key),
    compute: (key, resolvedOf) => this.computed(key, resolvedOf),
  });

  /** Whether a value with references is read through them (above), or only as written. */
  private readonly isDeep: boolean;

  constructor(reading: MakeReading, isDeep: boolean) {
    this.reading = reading;
    this.isDeep = isDeep;
  }

  /**
   * The text of a word that glues references to text (`$(MV)openapi_typescript@1`), where each
   * has one plain value the file sets, not one the run may give, and `$(strip …)` of such text;
   * undefined where one is not known.
   */
  textAt(written: string, offset: number): string | undefined {
    const textOfName = (name: string) => this.resolved.at(this.keyOf(name, offset));
    const call = calledTemplate(written);
    if (call === undefined) {
      return strippedText(written, textOfName);
    }
    const template = nameValue(this.reading, call.name, offset);
    // A `:=` template was expanded where it is set, with no arguments: not read here.
    const isDeferred = template?.expandAt === undefined || template.expandAt === offset;
    return template === undefined || !isDeferred
      ? undefined
      : strippedText(withCallArguments(template.value, call.arguments), textOfName);
  }

  /** The key of a name where `offset` is: offsets that see the same values share it. */
  private keyOf(name: string, offset: number): number {
    const id = `${lookupKeyAt(this.reading, offset)}\n${name}`;
    const found = this.keys.get(id);
    if (found !== undefined) {
      return found;
    }
    this.keys.set(id, this.places.length);
    this.places.push({ name, offset });
    return this.places.length - 1;
  }

  private valueOf(key: number): NameValue | undefined {
    if (!this.values.has(key)) {
      const { name, offset } = this.places[key] ?? { name: "", offset: 0 };
      const found = nameValue(this.reading, name, offset);
      this.values.set(
        key,
        this.isDeep || found === undefined ? found : { ...found, expandAt: undefined },
      );
    }
    return this.values.get(key);
  }

  private dependencies(key: number): number[] {
    const found = this.valueOf(key);
    const { expandAt } = found ?? {};
    if (found === undefined || expandAt === undefined) {
      return [];
    }
    return referencedNames(found.value).map((name) => this.keyOf(name, expandAt));
  }

  private computed(key: number, resolvedOf: (key: number) => string | undefined) {
    const found = this.valueOf(key);
    const { expandAt } = found ?? {};
    const expanded =
      found === undefined || expandAt === undefined
        ? found?.value
        : strippedText(found.value, (name) => resolvedOf(this.keyOf(name, expandAt)));
    // A value with blanks may keep a trailing one that splits the glued word: not read here.
    return expanded !== undefined && !UNREAD_VALUE_RE.test(expanded) ? expanded : undefined;
  }
}

/**
 * The one plain value of a name where `offset` is: a value with references is read where make
 * expands them, at the use for `=` and at the assignment for `:=`.
 */
function nameValue(reading: MakeReading, name: string, offset: number): NameValue | undefined {
  const values = valueAlternatives(reading, name, offset);
  const chains = lookupAt(reading, offset)(name);
  const [ranges] = values ?? [];
  const isKnown = values?.length === 1 && chains.length > 0 && !chains.some(isOpenChain);
  const value = ranges?.map(({ start, end }) => reading.text.slice(start, end)).join("");
  if (!isKnown || value === undefined) {
    return undefined;
  }
  const [segment, ...rest] = chains[0]?.segments ?? [];
  const assignment = segment?.kind === "piece" ? reading.assignments[segment.index] : undefined;
  if (rest.length > 0 || assignment === undefined || !value.includes(REFERENCE_MARK)) {
    return { value, expandAt: undefined };
  }
  const isRecursive = assignment.operator === RECURSIVE_ASSIGNMENT;
  return { value, expandAt: isRecursive ? offset : assignment.start };
}

/** `@`, `-` and `+` before a recipe line, which make takes off before the shell runs it. */
const RECIPE_PREFIX_RE = /^[@+-]+/;
const PATH_SEPARATOR = "/";

/**
 * Whether a known program text may run the generator: it names it, it starts another program
 * (a launcher or a wrapper such as `npx` or `env`, a shell), or it is a path to a file, which
 * the tool reads where the word is written, not here.
 */
function mayRunGenerator(known: string): boolean {
  const name = known.replace(RECIPE_PREFIX_RE, "");
  return (
    namesOriginalPackage(name) ||
    name.includes(PATH_SEPARATOR) ||
    SHELLS.has(name) ||
    LAUNCHERS.some(({ words }) => words[0] === name)
  );
}

/**
 * What a word that glues make expansions to text runs: the program of its text where the tool
 * knows each expansion and it may not run the generator (`$(MV)openapi_typescript@1` with
 * `MV := %mv%`), else a program the run decides, whose flags get a step.
 */
export function gluedProgram(
  texts: KnownTexts,
  written: string,
  offset: number,
): VariableProgramUse {
  const known = texts.textAt(written, offset);
  const mayBeGenerator = known === undefined || mayRunGenerator(known);
  return { written, program: mayBeGenerator ? "generator-or-other" : "other" };
}

/** A word of an expanded value that the shell reads as more than a plain word. */
const SHELL_WORD_RE = /[$"'\\`]/;

/**
 * The words a value may give where `offset` is (make-value-choices.ts), each segment expanded,
 * joined by a blank as the values of a conditional's branches are (make-variables.ts): every
 * word any path has. Undefined when one is not known, or a word may glue text across a choice.
 */
function choicesText(texts: KnownTexts, text: string, offset: number): string | undefined {
  return valueWords(text, (segment) => texts.textAt(segment, offset));
}

/**
 * The text of a value of one assignment whose references the tool knows (`FLAGS2 := $(FLAGS)`),
 * expanded where make expands them (make-programs.ts `lookupAt`), when it is plain words that
 * name no generator (`knownWordsText`): its old flags get a step, as those of a written value
 * do (eighteenth review); undefined otherwise, so the reference stays a value the tool does not
 * know. Only such a value replaces the written one: an edit inside it is never needed. A
 * recursive value (`=`) is expanded where it is used (`useOffset`), as make does.
 */
export function harmlessExpansion(
  texts: KnownTexts,
  chains: readonly MakeChain[],
  text: string,
  useOffset: number,
) {
  const { reading } = texts;
  const [chain, ...others] = chains;
  const [segment, ...rest] = chain?.segments ?? [];
  const isOnePiece = others.length === 0 && rest.length === 0 && segment?.kind === "piece";
  const assignment = isOnePiece ? reading.assignments[segment.index] : undefined;
  if (assignment === undefined || !text.includes(REFERENCE_MARK)) {
    return undefined;
  }
  const isRecursive = assignment.operator === RECURSIVE_ASSIGNMENT;
  return knownWordsText(texts, text, isRecursive ? useOffset : assignment.valueStart);
}

/**
 * The words that make text gives where `offset` is (`choicesText`), when they name no package
 * and hold no shell syntax: a step names their old flags, and nothing in them is edited. A word
 * that is a call in a recipe (`$(if $(X),-it,--alphabetize)`) is read so too (eighteenth review).
 */
export function knownWordsText(
  texts: KnownTexts,
  text: string,
  offset: number,
): string | undefined {
  const expanded = choicesText(texts, text, offset);
  const words = expanded?.split(BLANKS_RE).filter((word) => word !== "") ?? [];
  const isKnown =
    expanded !== undefined &&
    !namesOriginalPackage(expanded) &&
    !expanded.includes(GENERATOR_COMMAND) &&
    !words.some((word) => SHELL_WORD_RE.test(word));
  return isKnown ? expanded : undefined;
}
