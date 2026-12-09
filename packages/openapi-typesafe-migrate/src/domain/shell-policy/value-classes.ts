import { FLAG_RENAMES } from "../package-names.js";
import { gluedSignature } from "./glued-flags.js";
import type { SetClassOf } from "./reach-witnesses.js";
import { type ProgramSite, pathValueChange } from "./search-path.js";

/**
 * The class of a variable's value that the readers of a use decide by (reach-witnesses.ts): bits
 * for a value the tool does not know, one with an expansion (the run fills it), one with an old
 * flag of the generator, and a PATH value that adds a folder that may hold the generator or one
 * the tool cannot read; and the flags it spells glued to other text (glued-flags.ts). A reader
 * decides by "any value of a class", so the first set of each class stands for all of them.
 */

const UNKNOWN = 1;
const EXPANSION = 2;
const OLD_FLAG = 4;
const PATH_WRAPPER = 8;
const PATH_OPEN = 16;

const PATH_NAME = "PATH";
/** What the readers of a value take as text the run fills (unknown-flag-words.ts). */
const EXPANSION_RE = /\$|\{\{/;
const WORD_SPLIT_RE = /[\s"']+/;
const VALUE_SEPARATOR = "=";
const CLASS_SEPARATOR = "|";

/** Whether a value names an old flag of the generator, as a word or `--flag=value`. */
const holdsOldFlag = (value: string): boolean =>
  value
    .split(WORD_SPLIT_RE)
    .some((word) => FLAG_RENAMES.has(word.split(VALUE_SEPARATOR, 1)[0] ?? ""));

/** The class of a value of `name`, where the text that sets it runs. */
export function valueClass(name: string, value: string, site: ProgramSite): string {
  let mask = EXPANSION_RE.test(value) ? EXPANSION : 0;
  mask |= holdsOldFlag(value) ? OLD_FLAG : 0;
  if (name === PATH_NAME) {
    const change = pathValueChange(value, site);
    mask |= change === "wrapper" ? PATH_WRAPPER : change === "open" ? PATH_OPEN : 0;
  }
  const signature = site.signatures?.of(value) ?? gluedSignature(value);
  return `${mask}${CLASS_SEPARATOR}${signature}`;
}

/** The classes of the values of a text's sets, read from their texts and where the text runs. */
export function valueClasses(
  valueAt: (offset: number) => string | undefined,
  site: ProgramSite,
): SetClassOf {
  return (name, offset) => {
    const value = valueAt(offset);
    return value === undefined ? String(UNKNOWN) : valueClass(name, value, site);
  };
}
