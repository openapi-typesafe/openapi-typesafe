import type { OptionTable } from "./container-cli-options.js";

/**
 * Reads the options before the first operand of a command by a table of the options it knows
 * (container-cli-options.ts), as a Go CLI parses them (pflag): `--name value`, `--name=value`,
 * a cluster of short flags (`-it`), whose last letter may take the rest of the word or the next
 * word as its value (`-eX=1`, `-e X=1`), and `--` that ends them. An option that the table does
 * not know may take a value, so the operands after it are not known (round 21).
 */

/** The options read, with their values, and the words from the first operand on. */
export type OptionRead =
  | {
      readonly kind: "read";
      readonly options: ReadonlyMap<string, readonly string[]>;
      readonly rest: readonly string[];
    }
  | { readonly kind: "unknown" };

const OPTION_PREFIX = "-";
const LONG_PREFIX = "--";
const END_OF_OPTIONS = "--";
const VALUE_JOINER = "=";
const UNKNOWN: OptionRead = { kind: "unknown" };

/** The options of one word read so far, and how many words it took. */
interface WordRead {
  readonly found: readonly (readonly [string, string])[];
  readonly taken: number;
}

/** A long option: `--name`, with the next word as its value when it takes one, or `--name=v`. */
function longOption(word: string, next: string | undefined, table: OptionTable) {
  const joiner = word.indexOf(VALUE_JOINER);
  const name = joiner < 0 ? word : word.slice(0, joiner);
  const isKnown = table.values.has(name) || table.flags.has(name);
  if (!isKnown || (joiner < 0 && table.values.has(name) && next === undefined)) {
    return undefined;
  }
  if (joiner >= 0) {
    return { found: [[name, word.slice(joiner + 1)] as const], taken: 1 };
  }
  const takesValue = table.values.has(name);
  return {
    found: [[name, takesValue ? (next as string) : ""] as const],
    taken: takesValue ? 2 : 1,
  };
}

/** A cluster of short options: flags, then maybe one that takes the rest or the next word. */
function shortOptions(word: string, next: string | undefined, table: OptionTable) {
  const found: (readonly [string, string])[] = [];
  for (let at = 1; at < word.length; at += 1) {
    const name = `${OPTION_PREFIX}${word[at]}`;
    if (table.flags.has(name)) {
      found.push([name, ""]);
      continue;
    }
    if (!table.values.has(name)) {
      return undefined;
    }
    const rest = word.slice(at + 1);
    const attached = rest.startsWith(VALUE_JOINER) ? rest.slice(VALUE_JOINER.length) : rest;
    if (attached === "" && next === undefined) {
      return undefined;
    }
    found.push([name, attached === "" ? (next as string) : attached]);
    return { found, taken: attached === "" ? 2 : 1 };
  }
  return { found, taken: 1 };
}

/** The options of the word at `at`, or undefined for one the table does not know. */
function optionWord(words: readonly string[], at: number, table: OptionTable) {
  const word = words[at] as string;
  const next = words[at + 1];
  return word.startsWith(LONG_PREFIX)
    ? longOption(word, next, table)
    : shortOptions(word, next, table);
}

/** The options before the first operand, read by `table` (above). */
export function readOptions(words: readonly string[], table: OptionTable): OptionRead {
  const options = new Map<string, string[]>();
  let at = 0;
  while (at < words.length) {
    const word = words[at] as string;
    if (word === END_OF_OPTIONS) {
      at += 1;
      break;
    }
    if (!word.startsWith(OPTION_PREFIX) || word === OPTION_PREFIX) {
      break;
    }
    const read: WordRead | undefined = optionWord(words, at, table);
    if (read === undefined) {
      return UNKNOWN;
    }
    for (const [name, value] of read.found) {
      options.set(name, [...(options.get(name) ?? []), value]);
    }
    at += read.taken;
  }
  return { kind: "read", options, rest: words.slice(at) };
}
