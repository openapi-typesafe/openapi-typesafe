import type { Finding, Locate } from "../argument-findings.js";
import { FLAG_RENAMES } from "../package-names.js";

/**
 * Words that a caller passes on to a body that runs the generator are arguments of the generator:
 * `gen() { npx openapi-typescript "$@"; }` then `gen a.yaml -it`, a make `$(call run,-it)`
 * with `$(1)` in the body, or `alias gen='npx openapi-typescript'` then `gen a.yaml -it`. The
 * tool renames the generator's name but not the caller's words (ADR-048: a step unless proven
 * safe; renaming them is future work). Where every caller is known and none passes an old flag,
 * there is no step; a caller that passes one gets a step that names it; where the callers are not
 * known (a script's or an entrypoint's `"$@"`), the generator gets a step.
 */

const ASSIGN = "=";
/** Shell text that expands to something the tool cannot see in the caller's words. */
const EXPANSION_RE = /[$`]/;

/** What callers pass on: the old flags in their words, or that the tool cannot see them. */
export interface PassedFlags {
  readonly flags: readonly string[];
  readonly isKnown: boolean;
}

/** The callers of a body that the tool does not see. */
export const UNKNOWN_CALLERS: PassedFlags = { flags: [], isKnown: false };

/** The old flags in the words a caller passes, unknown when a word expands. */
export function passedFlags(words: readonly string[]): PassedFlags {
  if (words.some((word) => EXPANSION_RE.test(word))) {
    return UNKNOWN_CALLERS;
  }
  const flags = words.filter((word) => FLAG_RENAMES.has(word.split(ASSIGN)[0] as string));
  return { flags: [...new Set(flags)], isKnown: true };
}

/**
 * The step at a place whose caller's words reach the generator: none when the words are known
 * and pass no old flag; the flags passed when known; no flags (a generic step) when unknown.
 */
export function callerArgumentsSteps(offset: number, passed: PassedFlags, locate: Locate) {
  if (passed.isKnown && passed.flags.length === 0) {
    return [];
  }
  const location = locate(offset);
  const flags = passed.isKnown ? passed.flags : [];
  return [{ offset, manualStep: { kind: "caller-arguments", location, flags } } as Finding];
}
