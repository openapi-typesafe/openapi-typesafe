import { FLAG_RENAMES } from "../package-names.js";
import { runText, type WordAutomaton, wordAutomaton } from "../word-automata.js";

/**
 * Whether the pieces of a word, glued, may spell an old flag (`${F}t` with `F=-i`, `-$F` with
 * `F=it`, `-$1`): each piece is text, the values a variable may have, or open, any text the run
 * gives. An automaton for each flag (word-automata.ts) reads the pieces once with the set of
 * states it can be in, so the cost is the length of the values times the flag's length, however
 * many values combine. An open piece may take any characters but a blank (it would part words,
 * which the readers of whole variables decide) and `=` (`$DIR/a.yaml` is no `-it=…`): from each
 * state it reaches every state those characters reach.
 *
 * Two values that move every flag's automaton from each state to the same state spell the same
 * flags next to any text (`gluedSignature`), so a use that many sets reach reads one set of
 * each signature (reach-witnesses.ts) and decides as all of them would.
 */

/** A piece of a word as the reader of glued flags reads it. */
export type FlagPiece =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "values"; readonly values: readonly string[] }
  | { readonly kind: "open" };

/** A character that is in no flag: any other text of an open piece reads as it does. */
const OTHER_CHARACTER = "\u0001";
const BLANK = " ";
const BLANK_RE = /\s/;
/** Quotes, which the automata read as quoting and pass over (word-automata.ts). */
const QUOTES_RE = /["']/g;

interface FlagReader {
  readonly flag: string;
  readonly automaton: WordAutomaton;
  /** The characters an open piece may give that the automaton tells apart. */
  readonly alphabet: readonly string[];
}

const FLAG_READERS: readonly FlagReader[] = [...FLAG_RENAMES.keys()].map((flag) => ({
  flag,
  automaton: wordAutomaton(flag),
  alphabet: [...new Set([...flag, OTHER_CHARACTER])],
}));

/** Every state the automaton reaches from `states` through the characters of an open piece. */
function openStates(reader: FlagReader, states: ReadonlySet<number>): Set<number> {
  const reached = new Set(states);
  const pending = [...states];
  for (let state = pending.pop(); state !== undefined; state = pending.pop()) {
    for (const char of reader.alphabet) {
      const next = reader.automaton.step(state, char);
      if (!reached.has(next)) {
        reached.add(next);
        pending.push(next);
      }
    }
  }
  return reached;
}

/** The states after one piece. */
function pieceStates(reader: FlagReader, states: ReadonlySet<number>, piece: FlagPiece) {
  if (piece.kind === "open") {
    return openStates(reader, states);
  }
  const texts = piece.kind === "text" ? [piece.text] : piece.values;
  const next = new Set<number>();
  for (const state of states) {
    for (const text of texts) {
      next.add(runText(reader.automaton, state, text));
    }
  }
  return next;
}

/** The old flags the glued pieces may spell. */
export function gluedFlags(pieces: readonly FlagPiece[]): string[] {
  return FLAG_READERS.filter((reader) => {
    let states: ReadonlySet<number> = new Set([reader.automaton.start]);
    for (const piece of pieces) {
      states = pieceStates(reader, states, piece);
    }
    return [...states].some((state) => reader.automaton.isFound(state));
  }).map(({ flag }) => flag);
}

/** The state after the first word of a text, from `state`; it settles within the flag. */
function headState(automaton: WordAutomaton, state: number, head: string): number {
  let at = state;
  for (const char of head) {
    if (at === automaton.other || at === automaton.found) {
      return at;
    }
    at = automaton.step(at, char);
  }
  return at;
}

/**
 * The state a text moves an automaton to from each state. Only its first word depends on the
 * state, and only up to the flag's length; after a blank the run is the one from the start.
 */
function transitions(automaton: WordAutomaton, text: string): number[] {
  const blank = text.search(BLANK_RE);
  const head = blank === -1 ? text : text.slice(0, blank);
  const tail = blank === -1 ? undefined : runText(automaton, automaton.start, text.slice(blank));
  return Array.from({ length: automaton.states }, (_, state) => {
    const after = headState(automaton, state, head);
    // A blank after the first word ends it: a found flag stays found, any other word restarts.
    const isEnded = after === automaton.found || automaton.step(after, BLANK) === automaton.found;
    return tail === undefined ? after : isEnded ? automaton.found : tail;
  });
}

/**
 * What a value does to every flag's automaton, as one key: two values with one key spell the
 * same flags glued to any text. The cost is the value's length plus a constant.
 */
export function gluedSignature(value: string): string {
  const text = value.replace(QUOTES_RE, "");
  return FLAG_READERS.map(({ automaton }) => transitions(automaton, text).join(",")).join(";");
}

/**
 * The glued signatures of the values one reader of a project has seen, each computed once: the
 * files of a cycle of sources are read several times, with the same value texts each time.
 */
export class GluedSignatures {
  private readonly known = new Map<string, string>();

  of(value: string): string {
    let signature = this.known.get(value);
    if (signature === undefined) {
      signature = gluedSignature(value);
      this.known.set(value, signature);
    }
    return signature;
  }
}
