import { type HostWord, lookupCommand } from "./host-scripts.js";

/**
 * The commands of Windows that look a program up, as the lookup that the policy of shell
 * commands knows.
 */

/** The options that change nothing in what is looked up; `/q` is one of `where`. */
const PLAIN_OPTIONS: ReadonlySet<string> = new Set(["-name", "/q"]);
const ERROR_OPTIONS: ReadonlySet<string> = new Set(["-erroraction", "-ea"]);
const WILDCARD_RE = /[*?[]/;

/** The text of a word, in small letters; none for a word with a value in it. */
const closedText = ([part, ...others]: HostWord): string =>
  part === undefined || part.isOpen || others.length > 0 ? "" : part.text.toLowerCase();

/** The lookup of one program by its name; undefined for a command not in `lookups`. */
export function programLookup(words: readonly HostWord[], lookups: ReadonlySet<string>) {
  const [command = "", ...texts] = words.map(closedText);
  const isName = (text: string, at: number): boolean =>
    !PLAIN_OPTIONS.has(text) && ![text, texts[at - 1] ?? ""].some((one) => ERROR_OPTIONS.has(one));
  const names = words.slice(1).filter((_, at) => isName(texts[at] ?? "", at));
  const [name = []] = names;
  const isOne =
    names.length === 1 && closedText(name) !== "" && !WILDCARD_RE.test(closedText(name));
  return lookups.has(command) && isOne ? lookupCommand(name) : undefined;
}
