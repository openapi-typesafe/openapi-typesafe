import { passedFlags } from "./caller-arguments.js";

/**
 * The places where a project file runs a script by its path (`sh gen.sh -it` in a package.json
 * script, a recipe or a CI step) or calls a function of a sourced file by its name (`f -it`
 * after `. ./lib.sh`), with the words written after it up to the end of its command (ADR-048,
 * seventeenth review). A script's `$1` or `"$@"`, or a function's, gets its step at each such
 * place that passes old flags or words the tool does not see, so the step names the file and the
 * line where the flag is written. They are not renamed there: the text is read as plain words.
 */

/** A place that runs a script or calls a function, and what its words pass on. */
export interface CallerSite {
  /** The file and the line: `package.json:3`. */
  readonly location: string;
  readonly flags: readonly string[];
  /** Whether every word is written as it is, with no expansion. */
  readonly isKnown: boolean;
  /** Whether it passes on all of its own words (`sh gen.sh "$@"`). */
  readonly isForwarding: boolean;
}

/** The characters of a name, which a longer name has around the one looked for. */
const NAME_CHARACTER_RE = /[A-Za-z0-9._-]/;
/** Where the command that runs the name ends: a shell operator, a quote, or the line's end. */
const COMMAND_END_RE = /[;&|`"'()\n\r]/;
const BLANKS_RE = /\s+/;
/** A word that passes on all the words of its script or function: `"$@"`, `$*`. */
const ALL_WORDS_RE = /^"?\$\{?[@*]\}?"?$/;
const NEWLINE = "\n";
const QUOTED_ALL_WORDS_RE = /"\$\{?[@*]\}?"/g;
const ALL_WORDS = "$@";
const MAKE_REFERENCE_RE = /\$\(([A-Za-z_]\w*)\)/g;
const BRACED_NAME = "$${$1}";

/** The words after an occurrence of a name, up to its command's end on that line. */
function wordsAfter(text: string, end: number): string[] {
  const lineEnd = text.indexOf(NEWLINE, end);
  // A quoted `"$@"` is one word, not the end of the command its quotes would close.
  const rest = text.slice(end, lineEnd < 0 ? undefined : lineEnd);
  // A make reference `$(ARGS)` is one word, not a subshell its parenthesis would open.
  const line = rest.replace(QUOTED_ALL_WORDS_RE, ALL_WORDS).replace(MAKE_REFERENCE_RE, BRACED_NAME);
  const stop = line.search(COMMAND_END_RE);
  const command = stop < 0 ? line : line.slice(0, stop);
  return command.split(BLANKS_RE).filter((word) => word !== "");
}

/** A word that is one variable: `$ARGS`, `${ARGS}`, a make `$(ARGS)`. */
const VARIABLE_WORD_RE = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\}|\(([A-Za-z_]\w*)\))$/;
const QUOTES_RE = /["']/g;
const ASSIGN = "=";
/** The characters of make's assignment operators before their `=` (`:=`, `?=`, `+=`, `!=`). */
const OPERATOR_CHARACTERS = ":?+!";

/** A name with the operator characters before its `=` taken off its end. */
function withoutOperator(word: string): string {
  let end = word.length;
  while (end > 0 && OPERATOR_CHARACTERS.includes(word[end - 1] as string)) {
    end -= 1;
  }
  return word.slice(0, end);
}
/** The words that may come before an assigned name: `export`, make's `override`, `local`. */
const DECLARERS: ReadonlySet<string> = new Set([
  ...["export", "override", "local", "readonly", "declare"],
]);

/**
 * The words the assignments of a variable in a text give it (`ARGS = -it` in a Makefile,
 * `ARGS="-it"` in a script), split at blanks: the old flags a use of it may pass are named.
 */
function assignedWords(text: string, name: string): string[] {
  return text.split(NEWLINE).flatMap((line) => {
    const [head, ...rest] = line.split(ASSIGN);
    const words = (head ?? "").trim().split(BLANKS_RE);
    const target = withoutOperator(words.at(-1) ?? "");
    const isAssignment =
      rest.length > 0 && target === name && words.slice(0, -1).every((w) => DECLARERS.has(w));
    return isAssignment ? rest.join(ASSIGN).replace(QUOTES_RE, "").split(BLANKS_RE) : [];
  });
}

/** A site from the words after a name; the values of a variable word name their old flags. */
function siteOf(location: string, words: readonly string[], text: string): CallerSite {
  const passed = passedFlags(words.filter((word) => !ALL_WORDS_RE.test(word)));
  const isForwarding = words.some((word) => ALL_WORDS_RE.test(word));
  const assigned = words.flatMap((word) => {
    const match = VARIABLE_WORD_RE.exec(word);
    const name = match?.[1] ?? match?.[2] ?? match?.[3];
    return name === undefined ? [] : assignedWords(text, name);
  });
  const flags = [...new Set([...passed.flags, ...passedFlags(assigned).flags])];
  return { location, flags, isKnown: passed.isKnown && !isForwarding, isForwarding };
}

/** The places of `text` (the file at `path`) that run `name`, written whole. */
export function callerSitesIn(text: string, path: string, name: string): CallerSite[] {
  const sites: CallerSite[] = [];
  let line = 1;
  let counted = 0;
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const before = at === 0 ? "" : (text[at - 1] as string);
    const after = text[at + name.length] ?? "";
    if (NAME_CHARACTER_RE.test(before) || NAME_CHARACTER_RE.test(after)) {
      continue;
    }
    for (let next = text.indexOf(NEWLINE, counted); next >= 0 && next < at; ) {
      line += 1;
      counted = next + 1;
      next = text.indexOf(NEWLINE, counted);
    }
    sites.push(siteOf(`${path}:${line}`, wordsAfter(text, at + name.length), text));
  }
  return sites;
}
