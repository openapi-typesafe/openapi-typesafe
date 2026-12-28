import type { Finding, Locate } from "../argument-findings.js";
import { type ClosedSet, closedSet, type OpenEdge, openSet } from "../closed-set.js";
import { FLAG_RENAMES } from "../package-names.js";

/**
 * Words that a caller passes on to a body that runs the generator are arguments of the generator:
 * `gen() { npx openapi-typescript "$@"; }` then `gen a.yaml -it`, a make `$(call run,-it)`
 * with `$(1)` in the body, or `alias gen='npx openapi-typescript'` then `gen a.yaml -it`. Where a
 * function's callers in the script give it only literal words that reach the generator alone,
 * their old flags are renamed with the generator's name (graph-caller-steps.ts). Else, where
 * every caller is known and none passes an old flag, there is no step; otherwise a step names the
 * old flags the tool sees passed (ADR-048, sixteenth review), also where the callers are not all
 * known (a script's or an entrypoint's `"$@"`, with the flags of the runs the project shows).
 */

const ASSIGN = "=";
/**
 * Shell text that expands to something the tool cannot see in the caller's words, and the
 * placeholders that a runner fills with its own arguments (`run-s "gen -- {1}"`, `concurrently
 * -P "npm run gen -- {@}"`, round 21) where the tool does not fill them.
 */
const EXPANSION_RE = /[$`]|\{(?:\d+|@|\*)\}/;

/** Whether a word, as read after quote removal, holds text the tool cannot see (above). */
export const expandsWord = (value: string): boolean => EXPANSION_RE.test(value);
/** The default field separators of the shell (IFS). */
const FIELD_SEPARATOR_RE = /[ \t\n]+/;

/**
 * What callers pass on: the old flags in their words, closed when the tool sees every word,
 * else open with the edge it cannot see past.
 */
export type PassedFlags = ClosedSet<string>;

/**
 * The old flags in the words a caller passes, each written whole; open when a word expands
 * (`set -- "$@" -it` passes `-it` and words the tool does not see).
 */
export function passedFlags(words: readonly string[]): PassedFlags {
  const flags = words.filter(
    (word) => !expandsWord(word) && FLAG_RENAMES.has(word.split(ASSIGN)[0] as string),
  );
  const isOpen = words.some(expandsWord);
  const unique = [...new Set(flags)];
  return isOpen ? openSet(OPEN_WORDS, unique) : closedSet(unique);
}

const OPEN_WORDS: OpenEdge = "open-words";

/** The fields the shell splits words into with the default IFS, as an unquoted `$@` does. */
export const splitFields = (words: readonly string[]): string[] =>
  words.flatMap((word) => word.split(FIELD_SEPARATOR_RE)).filter((field) => field !== "");

/**
 * The step at a place whose caller's words reach the generator: none when the words are known
 * and pass no old flag; else one that names the old flags the tool sees passed (ADR-048,
 * sixteenth review), which is a generic step when it sees none.
 */
export function callerArgumentsSteps(offset: number, passed: PassedFlags, locate: Locate) {
  if (passed.kind === "closed" && passed.items.length === 0) {
    return [];
  }
  const location = locate(offset);
  const flags = passed.items;
  const edge = passed.kind === "open" ? passed.edge : undefined;
  const manualStep = { kind: "caller-arguments", location, flags, edge } as const;
  return [{ offset, manualStep } as Finding];
}
