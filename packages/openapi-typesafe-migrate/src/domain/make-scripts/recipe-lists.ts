import { appendAll } from "../list-append.js";
import { makeWords } from "../make-line-text.js";
import type { MakeRule } from "../make-line-types.js";
import type { MakeWordVariables } from "../make-variables.js";

/**
 * The words of a recipe that make replaces by several words: the prerequisites of the rule
 * (`$^`), and the files a pattern matches (`$(wildcard specs/*.yaml)`), written at the word or in
 * the variable it reads. A rule with one prerequisite gives one word.
 */

/** Every prerequisite of the rule: `$^`, `$+`, `$(^)`; not `$<`, which is the first alone. */
const PREREQUISITES_RE = /^\$(?:[\^+]|\([\^+]\)|\{[\^+]\})$/;
/** The function whose result is the list; `$(firstword $(wildcard …))` gives one word of it. */
const WILDCARD_RE = /^\$[({](?:sort\s+\$[({])?wildcard\s/;
const ANY_NAME = "*";
const BLANKS_RE = /\s+/;

/** Whether make gives a word of a rule's recipe, as the make text writes it, several words. */
export type RecipeLists = (rule: MakeRule, written: string, offset: number) => boolean;

/** Whether a word of a text is a list of the files that a pattern matches. */
const isWildcard = (text: string): boolean =>
  text.includes(ANY_NAME) &&
  makeWords(text, { start: 0, end: text.length }).some((word) => WILDCARD_RE.test(word.text));

/** The prerequisites of each target, over every `:` rule that names it, as make merges them. */
function mergedInputs(rules: readonly MakeRule[]): ReadonlyMap<string, readonly string[]> {
  const merged = new Map<string, string[]>();
  for (const { targets, inputs } of rules.filter((rule) => !rule.isDoubleColon)) {
    for (const target of targets) {
      const known = merged.get(target);
      if (known === undefined) {
        merged.set(target, [...inputs]);
      } else {
        appendAll(known, inputs);
      }
    }
  }
  return merged;
}

/** The reader of the lists of the rules of one make text. */
export function recipeLists(rules: readonly MakeRule[], words: MakeWordVariables): RecipeLists {
  let merged: ReadonlyMap<string, readonly string[]> | undefined;
  const textAt = (written: string, offset: number): string =>
    words.referenceOf(written, offset)?.value ?? written;
  /** Whether the rule has two prerequisites or more; one whose value is not known is one. */
  const hasSeveralInputs = (rule: MakeRule): boolean => {
    merged ??= mergedInputs(rules);
    const [target = ""] = rule.targets;
    const inputs = rule.isDoubleColon ? rule.inputs : (merged.get(target) ?? []);
    const texts = inputs.map((input) => textAt(input, rule.start));
    const names = texts.flatMap((text) => text.split(BLANKS_RE).filter((name) => name !== ""));
    return texts.some(isWildcard) || new Set(names).size > 1;
  };
  return (rule, written, offset) =>
    PREREQUISITES_RE.test(written) ? hasSeveralInputs(rule) : isWildcard(textAt(written, offset));
}
