import { redactLocationSecrets } from "../domain/url-secrets.js";
import { cliError } from "./cli-errors.js";
import { LONG_PREFIX, SHORT_PREFIX, VALUE_FLAG_NAMES, VALUE_SEPARATOR } from "./cli-flag-names.js";
import { isFlag } from "./written-flags.js";

/**
 * Groups of short flags (`-to out.ts`), written out as single flags before yargs-parser reads
 * them. yargs-parser guesses where a value starts: `-oo.ts` was the output `.ts`, and `-o./a.ts`
 * an object, which wrote a file named `[object Object]`.
 */

const LETTER = /^[a-z]/i;

/** A value flag with a letter after it: the letter may be a flag or the start of the value. */
function ambiguousValue(flag: string, group: string): Error {
  const at = group.indexOf(flag.slice(SHORT_PREFIX.length)) + 1;
  const shown = `${group.slice(0, at)}${redactLocationSecrets(group.slice(at))}`;
  return cliError(
    "CLI_FLAG_INVALID",
    `${shown}: ${flag} takes a value. Put a space or = between ${flag} and its value; in a group ` +
      `of short flags, ${flag} must be the last one.`,
  );
}

/**
 * The single flags of one group: each letter is a flag, and the text from the first character
 * that is no letter is the value of the flag before it (`-to./a.ts` is `-t` and `-o=./a.ts`).
 */
function flagsOfGroup(group: string): string[] {
  const flags: string[] = [];
  let rest = group.slice(SHORT_PREFIX.length);
  while (rest !== "") {
    const [letter = ""] = rest;
    const flag = `${SHORT_PREFIX}${letter}`;
    rest = rest.slice(letter.length);
    if (rest !== "" && !LETTER.test(rest)) {
      const value = rest.startsWith(VALUE_SEPARATOR) ? rest.slice(VALUE_SEPARATOR.length) : rest;
      return [...flags, `${flag}${VALUE_SEPARATOR}${value}`];
    }
    if (rest !== "" && VALUE_FLAG_NAMES.has(`${SHORT_PREFIX}${flag}`)) {
      throw ambiguousValue(flag, group);
    }
    flags.push(flag);
  }
  return flags;
}

/**
 * The arguments with each group of short flags as single flags. Fails with `CLI_FLAG_INVALID`
 * when a flag that takes a value has a letter right after it.
 */
export function withSingleShortFlags(options: readonly string[]): string[] {
  return options.flatMap((arg) =>
    isFlag(arg) && !arg.startsWith(LONG_PREFIX) ? flagsOfGroup(arg) : [arg],
  );
}
