import { openSet } from "./closed-set.js";
import { GENERATOR_COMMAND } from "./package-names.js";
import { type PassedFlags, passedFlags } from "./shell-policy/caller-arguments.js";

/**
 * The words a source file passes after a path to the generator's own program (ADR-048, round
 * 27): `execFileSync(process.execPath, [require.resolve("openapi-typescript/bin/cli.js"),
 * "a.yaml", "-it"])`. Renaming the path runs the new generator with those words, so the rename
 * goes through the same proof as a command's: the words are read up to the end of the list or
 * call that holds the path. They are closed only where each is a string literal; a name, a
 * spread, a template with a substitution, or a path kept in a variable gives open words.
 */

/** A path into the generator's package that runs it: its `bin` folder. */
const CLI_PATH_PREFIX = `${GENERATOR_COMMAND}/bin/`;
const QUOTES = "\"'`";
const OPENERS = "([{";
const CLOSERS = ")]}";
const SEPARATORS = ", \t\r\n";
const SUBSTITUTION = "${";
/** How far the words are read: a list of arguments longer than this is not read as closed. */
const READ_LIMIT = 2000;

/** Whether a module specifier names a program file of the generator's package. */
export const isGeneratorCliPath = (specifier: string): boolean =>
  specifier.startsWith(CLI_PATH_PREFIX);

/** The string literal that starts at `at`, and the offset after it; undefined for none. */
function literalAt(text: string, at: number): { value: string; next: number } | undefined {
  const quote = text[at] ?? "";
  if (quote === "" || !QUOTES.includes(quote)) {
    return undefined;
  }
  const close = text.indexOf(quote, at + 1);
  const value = close < 0 ? SUBSTITUTION : text.slice(at + 1, close);
  return value.includes(SUBSTITUTION) ? undefined : { value, next: close + 1 };
}

/** The offset after the calls that wrap the path (`require.resolve(…)`, `path.join(…)`). */
function afterWrappers(text: string, at: number): number {
  let index = at;
  while (index < text.length && (text[index] === ")" || SEPARATORS.includes(text[index] ?? ""))) {
    const isClose = text[index] === ")";
    index += 1;
    if (isClose && text[index] !== ")" && text[index] !== ",") {
      return index;
    }
  }
  return index;
}

/**
 * The old flags of the words after a generator path whose value ends at `end` (above): closed
 * where every word up to the end of the list that holds it is a string literal.
 */
export function cliPathArguments(text: string, end: number): PassedFlags {
  const words: string[] = [];
  const limit = Math.min(text.length, end + READ_LIMIT);
  for (let at = afterWrappers(text, end + 1); at < limit; ) {
    const character = text[at] ?? "";
    if (CLOSERS.includes(character)) {
      return passedFlags(words);
    }
    if (SEPARATORS.includes(character)) {
      at += 1;
      continue;
    }
    const literal = OPENERS.includes(character) ? undefined : literalAt(text, at);
    if (literal === undefined) {
      return openSet("open-words", passedFlags(words).items);
    }
    words.push(literal.value);
    at = literal.next;
  }
  return openSet("open-words", passedFlags(words).items);
}
