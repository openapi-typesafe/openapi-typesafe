import { FLAG_RENAMES } from "../package-names.js";
import { type Automaton, runText, wordAutomaton } from "../word-automata.js";

/**
 * The old flags a word gives through bash brace expansion (`-{x,it}` is `-x -it`,
 * `--{redoc,y}=r`, `-{h..j}t`): each word the lists make is read as one argument. The words are
 * never written out (their count is the product of the list sizes): an automaton for each flag
 * (word-automata.ts) reads the text once, each list from the states its start has, and the
 * states its alternatives end in go on after it. A quote or an escape keeps a brace as text; a
 * word with an expansion (`$`, a backquote) is read by the readers of variables instead.
 */

/** A character of a word, and whether a quote or an escape keeps it as text. */
interface WordCharacter {
  readonly char: string;
  readonly isQuoted: boolean;
}

/** What one character of a word does to the words its brace lists make. */
type BraceEvent =
  | { readonly kind: "text"; readonly char: string }
  | { readonly kind: "open" | "comma" | "close" }
  | { readonly kind: "sequence"; readonly words: readonly string[]; readonly close: number };

/** The unquoted brace pairs of a word: each close by its open, the open of each comma. */
interface BracePairs {
  readonly closes: ReadonlyMap<number, number>;
  readonly commaOpens: ReadonlyMap<number, number>;
  /** The opens of pairs that hold another pair, which are no sequence. */
  readonly outer: ReadonlySet<number>;
}

const SINGLE_QUOTE = "'";
const DOUBLE_QUOTE = '"';
const BACKSLASH = "\\";
const BRACE_OPEN = "{";
const BRACE_CLOSE = "}";
const BRACE_SEPARATOR = ",";
/** What the shell expands in a word, or inside double quotes. */
const EXPANSION_CHARACTERS: ReadonlySet<string> = new Set(["$", "`"]);
/** A sequence list's text: `1..9`, `a..e`, with an optional step. */
const SEQUENCE_RE = /^(?:-?\d+\.\.-?\d+|[A-Za-z]\.\.[A-Za-z])(?:\.\.-?\d+)?$/;
const NUMBER_SEQUENCE_RE = /^-?\d/;
const SEQUENCE_DOTS = "..";
/**
 * Words that read as every number of a sequence does: no flag holds a digit, so a number is
 * other text, but a sign may start a flag word and after `=` any text counts.
 */
const NUMBER_WORDS: readonly string[] = ["0", "-0"];

/** The characters of a word after quote removal, or undefined where it expands anything. */
function wordCharacters(raw: string): WordCharacter[] | undefined {
  const found: WordCharacter[] = [];
  let quote = "";
  for (let at = 0; at < raw.length; at++) {
    const char = raw[at] ?? "";
    if (quote === "" && (char === SINGLE_QUOTE || char === DOUBLE_QUOTE)) {
      quote = char;
    } else if (quote !== "" && char === quote) {
      quote = "";
    } else if (quote !== SINGLE_QUOTE && EXPANSION_CHARACTERS.has(char)) {
      return undefined;
    } else if (quote !== SINGLE_QUOTE && char === BACKSLASH && at + 1 < raw.length) {
      at++;
      found.push({ char: raw[at] ?? "", isQuoted: true });
    } else {
      found.push({ char, isQuoted: quote !== "" });
    }
  }
  return found;
}

/** The unquoted brace pairs of a word, in one pass. */
function bracePairs(characters: readonly WordCharacter[]): BracePairs {
  const closes = new Map<number, number>();
  const commaOpens = new Map<number, number>();
  const outer = new Set<number>();
  const opens: number[] = [];
  characters.forEach(({ char, isQuoted }, at) => {
    const open = opens.at(-1);
    if (isQuoted || (open === undefined && char !== BRACE_OPEN)) {
      return;
    }
    if (char === BRACE_OPEN) {
      opens.push(at);
    } else if (char === BRACE_CLOSE && open !== undefined) {
      closes.set(open, at);
      opens.pop();
      const parent = opens.at(-1);
      if (parent !== undefined) {
        outer.add(parent);
      }
    } else if (char === BRACE_SEPARATOR && open !== undefined) {
      commaOpens.set(at, open);
    }
  });
  return { closes, commaOpens, outer };
}

/** The words that a sequence list's items read as, or undefined where it is no sequence. */
function sequenceWords(inner: string): readonly string[] | undefined {
  if (!SEQUENCE_RE.test(inner)) {
    return undefined;
  }
  if (NUMBER_SEQUENCE_RE.test(inner)) {
    return NUMBER_WORDS;
  }
  const [from = 0, to = 0] = inner.split(SEQUENCE_DOTS).map((end) => end.charCodeAt(0));
  const [low, high] = from <= to ? [from, to] : [to, from];
  return Array.from({ length: high - low + 1 }, (_, index) => String.fromCharCode(low + index));
}

/** The sequence words of an unquoted pair that holds no other pair, or undefined. */
function pairSequence(characters: readonly WordCharacter[], open: number, close: number) {
  const inner = characters.slice(open + 1, close);
  return inner.some(({ isQuoted }) => isQuoted)
    ? undefined
    : sequenceWords(inner.map(({ char }) => char).join(""));
}

/** What each character of a word does to the words its brace lists make. */
function braceEvents(characters: readonly WordCharacter[]): BraceEvent[] {
  const { closes, commaOpens, outer } = bracePairs(characters);
  const lists = new Set([...commaOpens.values()].filter((open) => closes.has(open)));
  const listCloses = new Set([...lists].map((open) => closes.get(open)));
  return characters.map(({ char, isQuoted }, at): BraceEvent => {
    const owner = commaOpens.get(at);
    const close = closes.get(at);
    if (isQuoted) {
      return { kind: "text", char };
    }
    if (lists.has(at) || listCloses.has(at)) {
      return { kind: lists.has(at) ? "open" : "close" };
    }
    if (owner !== undefined && lists.has(owner)) {
      return { kind: "comma" };
    }
    if (close === undefined || outer.has(at)) {
      return { kind: "text", char };
    }
    const words = pairSequence(characters, at, close);
    return words === undefined ? { kind: "text", char } : { kind: "sequence", words, close };
  });
}

/** One list being read: the states at its start, and those its finished alternatives end in. */
interface OpenList {
  readonly start: ReadonlySet<number>;
  readonly ended: Set<number>;
}

/** The states after each of some texts, from each of some states. */
function statesAfter(automaton: Automaton, states: ReadonlySet<number>, texts: readonly string[]) {
  const next = new Set<number>();
  for (const state of states) {
    for (const text of texts) {
      next.add(runText(automaton, state, text));
    }
  }
  return next;
}

/** Whether any word the brace lists of a word make is the automaton's flag. */
function makesFlag(automaton: Automaton, events: readonly BraceEvent[]): boolean {
  const lists: OpenList[] = [];
  let states: ReadonlySet<number> = new Set([automaton.start]);
  for (let at = 0; at < events.length; at++) {
    const event = events[at] as BraceEvent;
    if (event.kind === "open") {
      lists.push({ start: states, ended: new Set() });
    } else if (event.kind === "sequence") {
      states = statesAfter(automaton, states, event.words);
      at = event.close;
    } else if (event.kind === "text") {
      states = statesAfter(automaton, states, [event.char]);
    } else {
      states = listEnd(lists, event.kind === "comma", states);
    }
  }
  return [...states].some((state) => automaton.isFound(state));
}

/**
 * The states after a comma of the innermost list (those at its start: the next alternative
 * starts there) or after its close (those its alternatives end in).
 */
function listEnd(lists: OpenList[], isComma: boolean, states: ReadonlySet<number>) {
  const list = lists.at(-1);
  if (list === undefined) {
    return states;
  }
  for (const state of states) {
    list.ended.add(state);
  }
  if (isComma) {
    return list.start;
  }
  lists.pop();
  return list.ended;
}

const FLAG_AUTOMATA = [...FLAG_RENAMES.keys()].map((flag) => ({
  flag,
  automaton: wordAutomaton(flag),
}));

/** The old flags that the words a word's brace lists make are, or none for a word with none. */
export function braceOldFlags(raw: string): string[] {
  const characters = raw.includes(BRACE_OPEN) ? wordCharacters(raw) : undefined;
  const events = characters === undefined ? [] : braceEvents(characters);
  if (!events.some(({ kind }) => kind === "open" || kind === "sequence")) {
    return [];
  }
  return FLAG_AUTOMATA.filter(({ automaton }) => makesFlag(automaton, events)).map(
    ({ flag }) => flag,
  );
}
