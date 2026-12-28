import { commandRoles } from "../command-roles.js";
import { appendAll } from "../list-append.js";
import type { ShellCommand } from "../shell-word-parts.js";

/**
 * The places in a Source that name variables without spelling their names: a list of names by
 * a prefix (`${!GEN_@}`, `${!GEN_*}`, `compgen -v GEN_`), which an indirect `${!v}` or an
 * `eval` then reads, or a dump of every variable (`set`, `declare -p`, `env`), whose text a
 * filter may pass to a shell. Each counts as a place of every variable whose name starts with
 * its prefix, so such a variable is never proven safe by its spelled places alone. A `compgen`
 * counts at its first argument, which no safe use covers, not at its name, which reads as a
 * call; a dump is a program word too, so it names every variable wherever it stands.
 */

/** A list of the names that start with a prefix, by indirect expansion: `${!GEN_@}`. */
const INDIRECT_PREFIX_RE = /\$\{!([A-Za-z_]\w*)[@*]\}/g;
/** A `compgen` command, up to the end of its command: its words say what it lists. */
const COMPGEN_RE = /\bcompgen([ \t]+)([^\n;&|)]*)/g;
/** Builtins that print every variable they cover, with its value, when given no names. */
const DUMPERS: ReadonlySet<string> = new Set([
  "declare",
  "typeset",
  "export",
  "readonly",
  "local",
  "printenv",
]);
/** `set` prints every variable only with no words at all: `set -e` and `set --` print none. */
const SET = "set";
/** `env` prints the environment when it launches no program: `env -u HOME`. */
const ENV = "env";
/** The options of `env` that take the next word as their value. */
const ENV_VALUE_OPTIONS: ReadonlySet<string> = new Set(["-u", "--unset", "-C", "--chdir"]);
const ASSIGNMENT = "=";
const BLANKS_RE = /[ \t]+/;
const QUOTES_RE = /["']/g;
const NAME_RE = /^[A-Za-z_]\w*$/;
const OPTION = "-";
const END_OF_OPTIONS = "--";
const ACTION_OPTION = "-A";
/** The actions and the option letters of `compgen` that list variable names. */
const VARIABLE_ACTIONS: ReadonlySet<string> = new Set(["variable", "export", "arrayvar"]);
const VARIABLE_LETTERS: ReadonlySet<string> = new Set(["v", "e"]);
/** The option letters that take no value; any other (`-P x`, `-W list`) may hide the prefix. */
const ACTION_LETTERS: ReadonlySet<string> = new Set([..."abcdefgjksuv"]);
const EVERY_NAME = "";

/** What the words of a `compgen` say: whether it lists variables, and its operands. */
interface CompgenWords {
  isVariables: boolean;
  isPlain: boolean;
  readonly operands: string[];
}

/** Reads the options and operands of a `compgen`, as bash does: `-av`, `-A variable`, `--`. */
function compgenWords(words: readonly string[]): CompgenWords {
  const read: CompgenWords = { isVariables: false, isPlain: true, operands: [] };
  for (let index = 0; index < words.length; index++) {
    const word = words[index] ?? "";
    if (word === END_OF_OPTIONS) {
      appendAll(read.operands, words.slice(index + 1));
      break;
    }
    if (word === ACTION_OPTION) {
      read.isVariables ||= VARIABLE_ACTIONS.has(words[++index] ?? "");
    } else if (word.startsWith(OPTION)) {
      const letters = [...word.slice(OPTION.length)];
      read.isVariables ||= letters.some((letter) => VARIABLE_LETTERS.has(letter));
      read.isPlain &&= letters.every((letter) => ACTION_LETTERS.has(letter));
    } else {
      read.operands.push(word);
    }
  }
  return read;
}

/**
 * The prefix of the variable names that a `compgen` lists, none for one that lists no
 * variables. A prefix that is not one plain name (`"$p"`, or one an option with a value may
 * hide) may be any, so it stands for every name.
 */
function compgenPrefix(text: string): string | undefined {
  const read = compgenWords(text.trim().split(BLANKS_RE).filter(Boolean));
  if (!read.isVariables) {
    return undefined;
  }
  const only = read.operands.length === 1 && read.isPlain ? (read.operands[0] ?? "") : "";
  const prefix = only.replace(QUOTES_RE, "");
  return NAME_RE.test(prefix) ? prefix : EVERY_NAME;
}

/** The places of each prefix that some text lists the variable names of. */
function prefixPlaces(source: string): Map<string, number[]> {
  const places = new Map<string, number[]>();
  const add = (prefix: string, place: number): void => {
    const list = places.get(prefix) ?? [];
    list.push(place);
    places.set(prefix, list);
  };
  for (const match of source.matchAll(INDIRECT_PREFIX_RE)) {
    add(match[1] ?? EVERY_NAME, match.index);
  }
  for (const match of source.matchAll(COMPGEN_RE)) {
    const prefix = compgenPrefix(match[2] ?? "");
    if (prefix !== undefined) {
      add(prefix, match.index + match[0].length - (match[2] ?? "").length);
    }
  }
  return places;
}

/**
 * Whether a simple command prints every variable: `set`, `declare -p`, `export`, `env` alone.
 * It is found by its program word, so a word `env` or `set` elsewhere (`python3 -m venv env`, a
 * comment, a case pattern) is none.
 */
function isDump(words: ShellCommand): boolean {
  const { program } = commandRoles(words);
  if (program === undefined) {
    return isEnvDump(words);
  }
  const name = words[program]?.value ?? "";
  const operands = words.slice(program + 1);
  if (name === SET) {
    return operands.length === 0;
  }
  return DUMPERS.has(name) && operands.every((word) => word.value.startsWith(OPTION));
}

/**
 * Whether a command with no program is `env` with only options and assignments after it. One
 * whose program the launchers do not name (`env A=1 node -v`) runs that program instead.
 */
function isEnvDump(words: ShellCommand): boolean {
  const at = words.findIndex((word) => word.value === ENV);
  if (at === -1) {
    return false;
  }
  for (let index = at + 1; index < words.length; index++) {
    const value = words[index]?.value ?? "";
    if (ENV_VALUE_OPTIONS.has(value)) {
      index++;
    } else if (!value.startsWith(OPTION) && !value.includes(ASSIGNMENT)) {
      return false;
    }
  }
  return true;
}

/**
 * The names of `names` that some place not proven safe (`isUnsafe`) lists by a prefix of the
 * name, or all of them when the Source dumps every variable. Each prefix is decided once and
 * each name walks a trie of the unsafe prefixes, so the work grows with the places and the
 * names' lengths, not with their product.
 */
export function enumeratedNames(
  source: string,
  commands: readonly ShellCommand[],
  names: ReadonlySet<string>,
  isUnsafe: (place: number) => boolean,
): Set<string> {
  if (commands.some(isDump)) {
    return new Set(names);
  }
  const unsafePrefixes = new Set<string>();
  for (const [prefix, places] of prefixPlaces(source)) {
    if (places.some(isUnsafe)) {
      unsafePrefixes.add(prefix);
    }
  }
  const root = prefixTrie(unsafePrefixes);
  return new Set(
    [...(unsafePrefixes.size === 0 ? [] : names)].filter((name) => hasPrefix(root, name)),
  );
}

/** A node of a trie of prefixes: the next characters, and whether a prefix ends here. */
interface PrefixNode {
  readonly next: Map<string, PrefixNode>;
  isEnd: boolean;
}

/** The trie of `prefixes`, built in time linear in their total length. */
function prefixTrie(prefixes: Iterable<string>): PrefixNode {
  const root: PrefixNode = { next: new Map(), isEnd: false };
  for (const prefix of prefixes) {
    let node = root;
    for (const char of prefix) {
      const child = node.next.get(char) ?? { next: new Map(), isEnd: false };
      node.next.set(char, child);
      node = child;
    }
    node.isEnd = true;
  }
  return root;
}

/** Whether some prefix of the trie starts `name`: one walk along it, linear in its length. */
function hasPrefix(root: PrefixNode, name: string): boolean {
  let node: PrefixNode | undefined = root;
  for (let index = 0; node !== undefined; index++) {
    if (node.isEnd) {
      return true;
    }
    node = index < name.length ? node.next.get(name[index] ?? "") : undefined;
  }
  return false;
}
