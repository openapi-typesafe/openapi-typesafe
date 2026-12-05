import { NPM_SPECIFIER_PREFIX } from "./command-launchers.js";
import { EXPANSION_MASK } from "./expansion-masks.js";
import { referenceEnd } from "./make-line-text.js";
import { GENERATOR_COMMAND, oldPackageInNodeModules, PACKAGE_RENAMES } from "./package-names.js";
import { maskedWordExpansions } from "./word-substitutions.js";

/** The words of a command that name the original packages, apart from the roles they have. */

/** A package name with an optional `npm:` prefix and `@version`. */
export function packageReference(value: string): { name: string; isPinned: boolean } {
  const bare = value.startsWith(NPM_SPECIFIER_PREFIX)
    ? value.slice(NPM_SPECIFIER_PREFIX.length)
    : value;
  const at = bare.indexOf("@", 1);
  return { name: at === -1 ? bare : bare.slice(0, at), isPinned: at !== -1 };
}

const DOLLAR = "$";
const PATH_SEPARATOR = "/";
const CLOSING: Readonly<Record<string, string>> = { "(": ")", "{": "}" };
/** A character of a shell variable name after `$` (`$NODE_BIN`). */
const SHELL_NAME_RE = /[A-Za-z0-9_]/;
/** A positional parameter is one digit after `$`: `$1openapi` is `$1` and then `openapi`. */
const DIGIT_RE = /[0-9]/;

/** Where the run of `char` from `from` of a word ends. */
function runEnd(word: string, from: number, isInRun: (char: string) => boolean): number {
  let end = from;
  while (end < word.length && isInRun(word[end] as string)) {
    end++;
  }
  return end;
}

/**
 * Where the expansion that starts with the `$` at `start` of a word ends: `$(…)`, `${…}`, a
 * masked one (expansion-masks.ts), a shell variable (`$NODE_BIN`, after make's `$$` too:
 * `$$PWD`), a positional parameter (`$1`), or `$` and one character (`$@`).
 */
function expansionEnd(word: string, start: number): number {
  const at = word[start + 1] === DOLLAR ? start + 2 : start + 1;
  if (CLOSING[word[at] ?? ""] !== undefined) {
    return referenceEnd(word, at - 1, word.length);
  }
  if (DIGIT_RE.test(word[at] ?? "")) {
    return at + 1;
  }
  const end =
    word[at] === EXPANSION_MASK
      ? runEnd(word, at, (char) => char === EXPANSION_MASK)
      : runEnd(word, at, (char) => SHELL_NAME_RE.test(char));
  return Math.min(Math.max(end, at + 1), word.length);
}

/** Whether a word is one expansion (`$(NM)`, `$NM`, a masked one). */
const isExpansion = (word: string): boolean =>
  word.startsWith(DOLLAR) && expansionEnd(word, 0) === word.length;

/**
 * Whether a path names a package in a folder that an expansion gives (`$(NM)/openapi-fetch`,
 * `./$(NM)/openapi-typescript/bin/cli.js`): the folder may be `node_modules`, as a folder
 * written out is read (`oldPackageInNodeModules`).
 */
function oldPackageInExpandedFolder(path: string): boolean {
  return [...PACKAGE_RENAMES.keys()].some((name) => {
    const inside = path.indexOf(`${PATH_SEPARATOR}${name}${PATH_SEPARATOR}`);
    const at =
      inside === -1 && path.endsWith(`${PATH_SEPARATOR}${name}`)
        ? path.length - name.length - 1
        : inside;
    return at !== -1 && isExpansion(path.slice(path.lastIndexOf(PATH_SEPARATOR, at - 1) + 1, at));
  });
}

/**
 * Whether a word names an original package: its name (`openapi-fetch`, `npm:x@1`), a file of it
 * in `node_modules` or in a folder an expansion gives, or a path to the generator's binary
 * (`$(npm bin)/openapi-typescript`).
 */
export function namesOldPackage(value: string): boolean {
  return (
    PACKAGE_RENAMES.has(packageReference(value).name) ||
    oldPackageInNodeModules(value) !== undefined ||
    oldPackageInExpandedFolder(value) ||
    value.endsWith(`/${GENERATOR_COMMAND}`)
  );
}

/**
 * Where the first expansion glued after other text starts (`openapi-typescript$(V)`), or the
 * word's length. An expansion at the start of the word is a folder of a path
 * (`$NODE_BIN/openapi-typescript`, `$(BIN)/openapi-typescript`), so it does not end it; nor
 * does one with a `/` after it (`openapi-typescript$(V)/x`, `a/$(V)/openapi-typescript`), as
 * the word is then a path under a folder, not a program.
 */
function gluedExpansionStart(word: string): number {
  let textStart = 0;
  for (let at = word.indexOf(DOLLAR); at !== -1; at = word.indexOf(DOLLAR, textStart)) {
    if (at > textStart) {
      return word.includes(PATH_SEPARATOR, at) ? word.length : at;
    }
    textStart = expansionEnd(word, at);
  }
  return word.length;
}

/** Where the expansions that start a word end (`$(X)` of `$(X)openapi-typescript`). */
function leadingExpansionsEnd(word: string): number {
  let end = 0;
  while (word[end] === DOLLAR) {
    end = expansionEnd(word, end);
  }
  return end;
}

/**
 * Whether a word (its `decisionValue`, or a value) names an original package, for listed
 * and ignored files alike (ignored-sources.ts). An expansion glued after name characters ends the
 * name (`openapi-typescript$(V)`, `…${EXT}`): with the variable empty, it runs the generator. An
 * expansion before a `/` is a folder, so the path is read as any path is
 * (`$$PWD/node_modules/.bin/openapi-typescript`). An expansion glued before a name
 * (`$(X)openapi-typescript`) makes a program the tool cannot name, which may be the generator,
 * so the name after it counts. A word that is only an expansion (`$$openapi`, the shell's
 * variable in a recipe) names no package.
 */
export function wordNamesOldPackage(value: string): boolean {
  const word = maskedWordExpansions(value);
  const name = word.slice(0, gluedExpansionStart(word));
  return namesOldPackage(name) || namesOldPackage(name.slice(leadingExpansionsEnd(name)));
}
