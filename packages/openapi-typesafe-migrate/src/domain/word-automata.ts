/**
 * Small automata that find a target in text one character at a time, so a reader can follow
 * many texts that share their start (the combinations of a word's holes, the words of a brace
 * list) without writing each out: it keeps the states it can be in, one per state, and their
 * count is bounded by the target's length.
 */

/** A deterministic automaton over the characters of a text. */
export interface Automaton {
  readonly start: number;
  readonly step: (state: number, char: string) => number;
  /** Whether a state at the end of the text has found the target. */
  readonly isFound: (state: number) => boolean;
}

const BLANK_RE = /\s/;
const VALUE_SEPARATOR = "=";

/**
 * An automaton that finds `target` as a whole word: blanks part words, and a word may go on with
 * `=` and a value (`--redoc=x`), as the readers of old flags read it (unknown-flag-words.ts).
 * State `n` is a word whose first `n` characters match the target.
 */
export function wordAutomaton(target: string): Automaton {
  const other = target.length + 1;
  const found = target.length + 2;
  const step = (state: number, char: string): number => {
    if (state === found) {
      return found;
    }
    if (BLANK_RE.test(char)) {
      return state === target.length ? found : 0;
    }
    if (state === target.length) {
      return char === VALUE_SEPARATOR ? found : other;
    }
    return state < target.length && target[state] === char ? state + 1 : other;
  };
  return { start: 0, step, isFound: (state) => state === found || state === target.length };
}

/** The failure links of the Knuth-Morris-Pratt search for a target. */
function failureLinks(target: string): number[] {
  const links = [0];
  let matched = 0;
  for (let at = 1; at < target.length; at++) {
    while (matched > 0 && target[at] !== target[matched]) {
      matched = links[matched - 1] ?? 0;
    }
    matched += target[at] === target[matched] ? 1 : 0;
    links.push(matched);
  }
  return links;
}

/** An automaton that finds `target` anywhere in the text (Knuth-Morris-Pratt). */
export function textAutomaton(target: string): Automaton {
  const links = failureLinks(target);
  const step = (state: number, char: string): number => {
    let matched = state;
    if (matched === target.length) {
      return matched;
    }
    while (matched > 0 && target[matched] !== char) {
      matched = links[matched - 1] ?? 0;
    }
    return target[matched] === char ? matched + 1 : 0;
  };
  return { start: 0, step, isFound: (state) => state === target.length };
}

/** The state an automaton is in after a text, from `state`. */
export const runText = (automaton: Automaton, state: number, text: string): number => {
  let at = state;
  for (const char of text) {
    at = automaton.step(at, char);
  }
  return at;
};
