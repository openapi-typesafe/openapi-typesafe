import { type HostWord, lookupCommand } from "./host-words.js";
import { mayNameGenerator } from "./package-names.js";
import { findInvocations } from "./shell-invocations/invocation-finder.js";

/**
 * The commands that look a program up: those of Windows, as the lookup that the policy of shell
 * commands knows, and those that a shell has.
 */

const SHELL_LOOKUPS: ReadonlySet<string> = new Set(["which", "type", "hash", "where", "where.exe"]);
const COMMAND = "command";
const LOOKUP_OPTION_RE = /^-[vV]$/;

/** Whether a text does nothing with the generator but look it up. */
export function onlyLooksUp(text: string): boolean {
  const named = findInvocations(text).invocations.filter(({ words }) =>
    words.some(({ value }) => mayNameGenerator(value)),
  );
  return (
    named.length > 0 &&
    named.every(({ words: [program, option] }) =>
      program?.value === COMMAND
        ? LOOKUP_OPTION_RE.test(option?.value ?? "")
        : SHELL_LOOKUPS.has(program?.value ?? ""),
    )
  );
}

/** The options that change nothing in what is looked up; `/q` is one of `where`. */
const PLAIN_OPTIONS: ReadonlySet<string> = new Set(["-name", "/q"]);
/** The options that take a value, which is no name of a program. */
const VALUE_OPTIONS: ReadonlySet<string> = new Set([
  ...["-erroraction", "-ea", "-commandtype", "-type", "-totalcount"],
]);
const WILDCARD_RE = /[*?[]/;

/** The text of a word, in small letters; none for a word with a value in it. */
const closedText = ([part, ...others]: HostWord): string =>
  part === undefined || part.isOpen || others.length > 0 ? "" : part.text.toLowerCase();

/** The lookup of one program by its name; undefined for a command not in `lookups`. */
export function programLookup(words: readonly HostWord[], lookups: ReadonlySet<string>) {
  const [command = "", ...texts] = words.map(closedText);
  const isName = (text: string, at: number): boolean =>
    !PLAIN_OPTIONS.has(text) && ![text, texts[at - 1] ?? ""].some((one) => VALUE_OPTIONS.has(one));
  const names = words.slice(1).filter((_, at) => isName(texts[at] ?? "", at));
  const [name = []] = names;
  const isOne =
    names.length === 1 && closedText(name) !== "" && !WILDCARD_RE.test(closedText(name));
  return lookups.has(command) && isOne ? lookupCommand(name) : undefined;
}
