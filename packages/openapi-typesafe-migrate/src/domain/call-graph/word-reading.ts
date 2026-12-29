import type { Invocation } from "../shell-invocations/found-invocations.js";
import {
  makeArgumentOf,
  type ParameterForm,
  parameterFormOf,
  readsPositional,
} from "../shell-lexer/parameter-forms.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import type { Span } from "../source/span.js";
import { ALL_WORDS, type Slot } from "./caller-slots.js";

/**
 * What a word of a shell command reads of its body's parameters (docs/architecture/
 * migrate-call-graph.md, "One reading of words"): nothing, exactly one slot, or open. The union
 * is closed and every form falls in it: a word is a slot only where its form is listed as
 * exact (parameter-forms.ts) or a variable copies one (parameter-copies.ts); any other word
 * that reads a parameter is open. There is no fourth answer, so no reader guesses.
 */
export type WordReading =
  /** The word reads none of its body's parameters: its words never reach through it. */
  | { readonly kind: "literal" }
  | {
      readonly kind: "slot";
      readonly slot: Slot;
      /** Whether the shell splits the words (`$@`, `$1` outside double quotes). */
      readonly isSplit: boolean;
      /** Whether it is proven to give one field (`"$2"`). */
      readonly isOneField: boolean;
      /** Whether a make argument fills it (`$(1)`), not the shell. */
      readonly isHole?: boolean;
      /** Whether a variable copies it (parameter-copies.ts): its slot is read where it is set. */
      readonly isCopy?: boolean;
    }
  /** The word may hold any of its body's words, or of the slots `among`, at no known place. */
  | {
      readonly kind: "open";
      readonly among?: readonly Slot[];
      /** Whether a variable may copy them, so no later change of the parameters moves them. */
      readonly isCopy?: boolean;
    };

/**
 * The names that the tool around the shell fills in a text (just: `{{flags}}`, an exported
 * `$flags`), beside the parameters of its shell bodies.
 */
export interface OuterNames {
  /** The slot that a whole expansion, as written, reads exactly. */
  readonly slotAt: (written: string) => Slot | undefined;
  /** The slots of every name that a written text may read. */
  readonly slotsIn: (written: string) => readonly Slot[];
  /** The slots of the whole text. */
  readonly all: readonly Slot[];
  /** What a hole that a shell fills reads (second-shell-holes.ts), if it reads a parameter. */
  readonly holeAt?: ((hole: Span) => HoleRead | undefined) | undefined;
}

/** The slot a hole reads, and whether it reads exactly that one. */
export interface HoleRead {
  readonly slot: Slot;
  readonly isExact: boolean;
}

/** The names of a text that no tool fills. */
export const NO_OUTER_NAMES: OuterNames = { slotAt: () => undefined, slotsIn: () => [], all: [] };

/** The reading of the word at `index` of a command. */
export type WordReader = (command: Invocation, index: number) => WordReading;

export const LITERAL_WORD: WordReading = { kind: "literal" };
export const OPEN_WORD: WordReading = { kind: "open" };

/** The forms that read the caller's words. */
export const POSITIONAL_FORMS: ReadonlySet<ParameterForm["kind"]> = new Set([
  "positional",
  "positional-default",
  "open-positional",
]);

/** The reading of a parameter form as a whole word, if the form is an exact one. */
function exactForm(form: ParameterForm, isQuoted: boolean): WordReading | undefined {
  switch (form.kind) {
    case "positional": {
      const read = slotReading(form.slot, isQuoted || form.isQuoted === true);
      return form.isOptional === true && !isQuoted ? { ...read, isOneField: false } : read;
    }
    case "positional-default":
      // The default stands where the word is empty: a written word that is no option, which
      // an old flag would be, adds nothing the generator reads as a flag.
      return form.fallback.startsWith("-")
        ? undefined
        : slotReading({ kind: "at", position: form.position }, isQuoted);
    case "open-positional":
    case "named":
    case "other":
      return undefined;
  }
}

/** The slot of a form that reads the caller's words, all of them where it is no exact one. */
export function readForm(form: ParameterForm): HoleRead {
  const read = exactForm(form, true);
  return read?.kind === "slot"
    ? { slot: read.slot, isExact: true }
    : { slot: ALL_WORDS, isExact: false };
}

const slotReading = (slot: Slot, isQuoted: boolean): Extract<WordReading, { kind: "slot" }> => ({
  kind: "slot",
  slot,
  isSplit: !isQuoted,
  // just joins the words of a variadic parameter to one text: one field in quotes.
  isOneField: isQuoted && slot.kind !== "from",
});

/** The exact slot of a word that is one parameter as a whole, in one pair of quotes at most. */
function wholeSlot(
  text: string,
  parts: readonly WordPart[],
  isQuoted: boolean,
  outer: OuterNames | undefined,
): WordReading | undefined {
  const [part, ...rest] = parts;
  if (part === undefined || rest.length > 0) {
    return undefined;
  }
  const written = text.slice(part.span.start, part.span.end);
  switch (part.kind) {
    case "double-quoted":
      return isQuoted ? undefined : wholeSlot(text, part.parts, true, outer);
    case "single-quoted": {
      const [hole, ...others] = part.holes;
      const isWhole = hole?.span.start === part.body.start && hole.span.end === part.body.end;
      return isWhole && others.length === 0 ? wholeSlot(text, [hole], true, outer) : undefined;
    }
    case "hole": {
      const filled = outer?.holeAt?.(part.span);
      if (filled !== undefined) {
        return filled.isExact ? slotReading(filled.slot, isQuoted) : undefined;
      }
      const named = outer?.slotAt(written);
      if (named !== undefined) {
        return slotReading(named, isQuoted);
      }
      const position = makeArgumentOf(written);
      const slot: Slot | undefined = position === undefined ? undefined : { kind: "at", position };
      return slot === undefined ? undefined : { ...slotReading(slot, isQuoted), isHole: true };
    }
    case "param": {
      const named = outer?.slotAt(written);
      return named === undefined
        ? exactForm(parameterFormOf(written), isQuoted)
        : slotReading(named, isQuoted);
    }
    default:
      return undefined;
  }
}

/** Whether a word's parts expand anything: a parameter, a substitution, an arithmetic. */
export function mayExpand(parts: readonly WordPart[]): boolean {
  return parts.some(partMayExpand);
}

function partMayExpand(part: WordPart): boolean {
  switch (part.kind) {
    case "literal":
    case "escape":
      return false;
    case "single-quoted":
      // make or just fills a hole before the shell reads the quotes around it.
      return part.holes.length > 0;
    case "double-quoted":
      return mayExpand(part.parts);
    case "param":
    case "hole":
    case "subst":
    case "arith":
    case "backquote":
    case "array-list":
      return true;
  }
}

/** Whether a part reads a parameter of its body in any form. */
export function partReadsPositional(text: string, part: WordPart): boolean {
  const written = text.slice(part.span.start, part.span.end);
  switch (part.kind) {
    case "literal":
    case "escape":
    case "single-quoted":
      return false;
    case "double-quoted":
      return part.parts.some((inner) => partReadsPositional(text, inner));
    case "param":
      return POSITIONAL_FORMS.has(parameterFormOf(written).kind);
    case "hole":
      // A hole is a reference of the format around the shell (make, just): make's `$@`, `$*`
      // and `$<` are its automatic variables, and a make argument glued to text (`$(1).yaml`)
      // is read by the make reading of its template (make-call-templates.ts), which fills the
      // hole before the shell runs. None is a parameter of the shell body.
      return false;
    case "subst":
    case "arith":
    case "backquote":
    case "array-list":
      return readsPositional(written);
  }
}

/**
 * Whether a whole expansion (`$1`, `${@:2}`, `${2:-x}`) reads exactly one slot of its body's
 * parameters, as `readParts` reads it; any other form that reads one is open.
 */
export const isExactParameter = (written: string): boolean =>
  exactForm(parameterFormOf(written), false) !== undefined;

/** The outer names that a part may read: a quote or an escape hides a `$name`, never a hole. */
function outerSlots(text: string, part: WordPart, outer: OuterNames): readonly Slot[] {
  switch (part.kind) {
    case "literal":
    case "escape":
      return [];
    case "single-quoted":
      return part.holes.flatMap((hole) => outerSlots(text, hole, outer));
    case "double-quoted":
      return part.parts.flatMap((inner) => outerSlots(text, inner, outer));
    default: {
      const filled = part.kind === "hole" ? outer.holeAt?.(part.span) : undefined;
      return filled === undefined
        ? outer.slotsIn(text.slice(part.span.start, part.span.end))
        : [filled.slot];
    }
  }
}

/** What a word's parts read of the parameters and the outer names, by their own forms (above). */
export function readParts(
  text: string,
  parts: readonly WordPart[],
  outer?: OuterNames,
): WordReading {
  const slot = wholeSlot(text, parts, false, outer);
  if (slot !== undefined) {
    return slot;
  }
  const named = outer === undefined ? [] : parts.flatMap((part) => outerSlots(text, part, outer));
  const isPositional = parts.some((part) => partReadsPositional(text, part));
  if (named.length > 0) {
    return { kind: "open", among: isPositional ? [ALL_WORDS, ...named] : named };
  }
  return isPositional ? OPEN_WORD : LITERAL_WORD;
}

/** The reader of words by their own forms only: for a text that sets no variables. */
export const readOwnForm: WordReader = (command, index) =>
  readParts(command.script.text, command.lexed[index]?.parts ?? []);
