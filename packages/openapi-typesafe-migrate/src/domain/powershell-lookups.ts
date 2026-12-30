import { type HostWord, lookupCommand } from "./host-scripts.js";

/**
 * The commands of PowerShell that look a program up (`Get-Command npx`), as the lookup that the
 * policy of shell commands knows.
 */

/** The start of a condition, up to the command that it tests. */
export const TESTED_RE = /if[ \t]*\((?:[ \t(!]|-not\b|\$null[ \t]+-ne\b)*/iy;
/** What drops the result of a command, so that only its success counts. */
export const DROPPED_RE = /\|[ \t]*Out-Null\b/iy;
const LOOKUPS: ReadonlySet<string> = new Set(["get-command", "gcm", "where.exe"]);
const NAME_OPTION = "-name";
const ERROR_OPTIONS: ReadonlySet<string> = new Set(["-erroraction", "-ea"]);
const WILDCARD_RE = /[*?[]/;

/** The text of a word, in small letters; none for a word with a value in it. */
const closedText = ([part, ...others]: HostWord): string =>
  part === undefined || part.isOpen || others.length > 0 ? "" : part.text.toLowerCase();

/** The lookup of one program by its name; undefined for any other command. */
export function programLookup(words: readonly HostWord[]) {
  const [command = "", ...texts] = words.map(closedText);
  const isName = (text: string, at: number): boolean =>
    text !== NAME_OPTION && ![text, texts[at - 1] ?? ""].some((one) => ERROR_OPTIONS.has(one));
  const names = words.slice(1).filter((_, at) => isName(texts[at] ?? "", at));
  const [name = []] = names;
  const isOne =
    names.length === 1 && closedText(name) !== "" && !WILDCARD_RE.test(closedText(name));
  return LOOKUPS.has(command) && isOne ? lookupCommand(name) : undefined;
}
