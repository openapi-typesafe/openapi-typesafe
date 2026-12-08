import { FLAG_RENAMES, GENERATOR_COMMAND, PACKAGE_RENAMES } from "./package-names.js";
import { type Automaton, runText, textAutomaton, wordAutomaton } from "./word-automata.js";

/**
 * Whether any combination of a word's matrix values spells a text the readers of hole values
 * decide by, without listing the combinations (their count is the product of the value counts).
 * The word is a row of parts: plain text and holes, each hole one of its values. An automaton
 * for each target (word-automata.ts) reads the row once, keeping one combination for each state
 * it can be in, so the cost is the length of the values times the states, however many
 * combinations there are. A target any combination spells gives that combination as a witness:
 * a real text of the word, so the readers decide by it as they would by all of them.
 *
 * The targets are an old flag as a whole word (`-it`, `--redoc=x`), as unknown-flag-words.ts
 * reads it, an original package name anywhere, as script-findings.ts reads it, and the
 * generator's command anywhere, which a program word needs to run it.
 */

/** One part of a word: plain text, or a hole with the values it may take. */
export type WordPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "hole"; readonly values: readonly string[] };

/** The values chosen for the holes so far, newest first, shared between states. */
interface Choices {
  readonly value: number;
  readonly earlier: Choices | undefined;
}

const NO_CHOICE = 0;

/** The states after one part, each with one combination of values that reaches it. */
function partStates(
  automaton: Automaton,
  states: ReadonlyMap<number, Choices | undefined>,
  part: WordPart,
): Map<number, Choices | undefined> {
  const next = new Map<number, Choices | undefined>();
  for (const [state, choices] of states) {
    if (part.kind === "text") {
      next.set(runText(automaton, state, part.text), choices);
      continue;
    }
    part.values.forEach((value, index) => {
      const reached = runText(automaton, state, value);
      if (!next.has(reached)) {
        next.set(reached, { value: index, earlier: choices });
      }
    });
  }
  return next;
}

/** The text of the word with the chosen values in its holes. */
function chosenText(parts: readonly WordPart[], choices: Choices | undefined): string {
  const values: number[] = [];
  for (let at = choices; at !== undefined; at = at.earlier) {
    values.push(at.value);
  }
  values.reverse();
  let hole = 0;
  return parts
    .map((part) =>
      part.kind === "text" ? part.text : (part.values[values[hole++] ?? NO_CHOICE] ?? ""),
    )
    .join("");
}

/** A combination of the word that the automaton finds its target in, or undefined for none. */
function witness(parts: readonly WordPart[], automaton: Automaton): string | undefined {
  let states = new Map<number, Choices | undefined>([[automaton.start, undefined]]);
  for (const part of parts) {
    states = partStates(automaton, states, part);
  }
  const found = [...states].find(([state]) => automaton.isFound(state));
  return found === undefined ? undefined : chosenText(parts, found[1]);
}

const DECIDING_AUTOMATA: readonly Automaton[] = [
  ...[...FLAG_RENAMES.keys()].map(wordAutomaton),
  ...[...PACKAGE_RENAMES.keys()].map(textAutomaton),
];
const GENERATOR_AUTOMATON = textAutomaton(GENERATOR_COMMAND);

/** One combination of the word for each old flag and original package any combination holds. */
export const decidingWitnesses = (parts: readonly WordPart[]): string[] => [
  ...new Set(
    DECIDING_AUTOMATA.map((automaton) => witness(parts, automaton)).filter(
      (text): text is string => text !== undefined,
    ),
  ),
];

/** Whether any combination of the word holds the generator's command. */
export const mayHoldGenerator = (parts: readonly WordPart[]): boolean =>
  witness(parts, GENERATOR_AUTOMATON) !== undefined;
