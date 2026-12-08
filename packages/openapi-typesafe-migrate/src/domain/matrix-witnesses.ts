import { FLAG_RENAMES, GENERATOR_COMMAND, PACKAGE_RENAMES } from "./package-names.js";
import { type Automaton, runText, textAutomaton, wordAutomaton } from "./word-automata.js";

/**
 * Whether any combination of a word's hole values spells a text the readers of hole values
 * decide by, without listing the combinations (their count is the product of the value counts).
 * The word is a row of parts: plain text and holes, each hole one of its values. An automaton
 * for each target (word-automata.ts) reads the row once, keeping one combination for each state
 * it can be in, so the cost is the length of the values times the states, however many
 * combinations there are. A target any combination spells gives that combination as a witness:
 * a real text of the word, so the readers decide by it as they would by all of them.
 *
 * Holes that read one key (`${{ matrix.a }}${{ matrix.a }}`) take one value: a state keeps the
 * value of each key that a later hole reads again, and forgets it after the key's last hole, so
 * a word whose keys are all different costs no more.
 *
 * The targets are an old flag as a whole word (`-it`, `--redoc=x`), as unknown-flag-words.ts
 * reads it, an original package name anywhere, as script-findings.ts reads it, and the
 * generator's command anywhere, which a program word needs to run it.
 */

/** One part of a word: plain text, or a hole of a key with the values it may take. */
export type WordPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "hole"; readonly key: string; readonly values: readonly string[] };

/** The values chosen for the holes so far, newest first, shared between states. */
interface Choices {
  readonly value: number;
  readonly earlier: Choices | undefined;
}

/** One state of the automaton with the values of the keys read again later. */
interface Reached {
  readonly state: number;
  readonly kept: ReadonlyMap<string, number>;
  readonly choices: Choices | undefined;
}

const NO_CHOICE = 0;
const NO_KEPT: ReadonlyMap<string, number> = new Map();

/** The key of a reached state: the state and the kept values, in key order. */
const reachedKey = (state: number, kept: ReadonlyMap<string, number>): string =>
  `${state}|${[...kept].map(([key, value]) => `${key}=${value}`).join(",")}`;

/** The index of the last hole of each key. */
function lastHoles(parts: readonly WordPart[]): Map<string, number> {
  const last = new Map<string, number>();
  parts.forEach((part, index) => {
    if (part.kind === "hole") {
      last.set(part.key, index);
    }
  });
  return last;
}

/** The kept values after a hole: its key's value while a later hole reads the key. */
function keptAfter(reached: Reached, key: string, value: number, isLast: boolean) {
  const kept = new Map(reached.kept);
  if (isLast) {
    kept.delete(key);
  } else {
    kept.set(key, value);
  }
  return kept;
}

/** The states after one hole, each with one combination of values that reaches it. */
function holeStates(
  automaton: Automaton,
  states: ReadonlyMap<string, Reached>,
  hole: Extract<WordPart, { kind: "hole" }>,
  isLast: boolean,
): Map<string, Reached> {
  const next = new Map<string, Reached>();
  for (const reached of states.values()) {
    const chosen = reached.kept.get(hole.key);
    hole.values.forEach((value, index) => {
      if (chosen !== undefined && chosen !== index) {
        return;
      }
      const state = runText(automaton, reached.state, value);
      const kept = keptAfter(reached, hole.key, index, isLast);
      const key = reachedKey(state, kept);
      if (!next.has(key)) {
        next.set(key, { state, kept, choices: { value: index, earlier: reached.choices } });
      }
    });
  }
  return next;
}

/** The states after one part. */
function partStates(
  automaton: Automaton,
  states: ReadonlyMap<string, Reached>,
  part: WordPart,
  isLast: boolean,
): Map<string, Reached> {
  if (part.kind === "hole") {
    return holeStates(automaton, states, part, isLast);
  }
  const next = new Map<string, Reached>();
  for (const reached of states.values()) {
    const state = runText(automaton, reached.state, part.text);
    next.set(reachedKey(state, reached.kept), { ...reached, state });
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
  const last = lastHoles(parts);
  const start: Reached = { state: automaton.start, kept: NO_KEPT, choices: undefined };
  let states = new Map([[reachedKey(start.state, NO_KEPT), start]]);
  parts.forEach((part, index) => {
    const isLast = part.kind === "hole" && last.get(part.key) === index;
    states = partStates(automaton, states, part, isLast);
  });
  const found = [...states.values()].find(({ state }) => automaton.isFound(state));
  return found === undefined ? undefined : chosenText(parts, found.choices);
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
