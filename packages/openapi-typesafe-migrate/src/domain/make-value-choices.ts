import { choiceArguments, type Expansion, expansionsIn } from "./make-expansions.js";
import { referenceCloses } from "./make-reference-closes.js";

/**
 * The texts a make value may give, read through the calls of functions whose value is one of
 * their arguments (`$(if COND,THEN,ELSE)`, `$(or A,B)`, `$(and A,B)`, `$(strip …)`): each such
 * call is each of those arguments or nothing, glued to the text around it. Any other expansion
 * (`$(FLAGS)`, `$(call …)`) stays as written, for its reader to know or not.
 */

/**
 * The most texts one value is read as. Each call multiplies them, so a value of many calls is
 * not known rather than read in a time that grows with the product; real values have a few.
 */
const MAX_VALUE_CHOICES = 64;
/** How deep calls nested in an argument are read; a deeper one makes the value not known. */
const MAX_CHOICE_DEPTH = 16;
const NOTHING = "";

/** Each text the value may give, or undefined over the bounds above. */
export function valueChoices(text: string): string[] | undefined {
  return choicesIn(text, referenceCloses(text), { start: 0, end: text.length }, 0);
}

/** The choices of `range` of `text`: its plain parts with each expansion's choices between. */
function choicesIn(
  text: string,
  closes: ReadonlyMap<number, number>,
  range: Expansion,
  depth: number,
): string[] | undefined {
  let choices = [NOTHING];
  let index = range.start;
  for (const expansion of expansionsIn(text, closes, range)) {
    const own = expansionChoices(text, closes, expansion, depth);
    const plain = text.slice(index, expansion.start);
    const next = own === undefined ? undefined : glued(choices, plain, own);
    if (next === undefined) {
      return undefined;
    }
    choices = next;
    index = expansion.end;
  }
  const rest = text.slice(index, range.end);
  return choices.map((choice) => choice + rest);
}

/** Each choice so far, then `plain`, then each choice of the next expansion; undefined if many. */
function glued(choices: readonly string[], plain: string, own: readonly string[]) {
  if (choices.length * own.length > MAX_VALUE_CHOICES) {
    return undefined;
  }
  return choices.flatMap((choice) => own.map((one) => choice + plain + one));
}

/** The texts one expansion may give: a choice call's arguments or nothing, else as written. */
function expansionChoices(
  text: string,
  closes: ReadonlyMap<number, number>,
  expansion: Expansion,
  depth: number,
): string[] | undefined {
  const written = [text.slice(expansion.start, expansion.end)];
  const found = choiceArguments(text, expansion);
  if (found === undefined) {
    return written;
  }
  if (depth >= MAX_CHOICE_DEPTH) {
    return undefined;
  }
  // A call that make decides gives one argument for certain; any other may give nothing.
  const choices = new Set(found.isDecided && found.found.length > 0 ? [] : [NOTHING]);
  for (const argument of found.found) {
    const inner = choicesIn(text, closes, argument, depth + 1);
    if (inner === undefined) {
      return undefined;
    }
    for (const choice of inner) {
      choices.add(choice);
    }
  }
  return choices.size > MAX_VALUE_CHOICES ? undefined : [...choices];
}
