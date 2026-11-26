/**
 * The shape rule of the patterns that the free-text scans search with (url-patterns.ts): what
 * one try of a pattern may read. A bounded quantifier reads a fixed number of characters. An
 * unbounded one (`*`, `+`, `{n,}`, also lazy) is allowed only in a global pattern, outside any
 * group (so never in a lookaround), on a character class that a lookbehind at the start of its
 * alternative refuses (`(?<![a-z])[a-z]+:`), and only one in that alternative: a try enters such
 * a run only at its start, so the tries of one search read each run a fixed number of times
 * (ADR-033).
 */

/** A quantifier at the start of a text: `?`, `*`, `+`, `{n}`, `{n,}` or `{n,m}`, maybe lazy. */
const QUANTIFIER = /^(?:[*+?]|\{\d+(?:,\d*)?\})\??/;
/** A quantifier with no upper bound. */
const UNBOUNDED = /^(?:[*+]|\{\d+,\})/;
const ESCAPE = "\\";
const CLASS_START = "[";
const CLASS_END = "]";
const GROUP_START = "(";
const GROUP_END = ")";
const ALTERNATIVE = "|";

/** A quantifier of a pattern, the atom it applies to and where it stands. */
interface Quantified {
  readonly atom: string;
  readonly quantifier: string;
  readonly depth: number;
  readonly alternativeStart: number;
}

/** The index after the character class that starts at `start`. */
function classEnd(source: string, start: number): number {
  let index = start + 1;
  while (index < source.length && source.charAt(index) !== CLASS_END) {
    index += source.charAt(index) === ESCAPE ? 2 : 1;
  }
  return index + 1;
}

/** Where the scan of a source is: its group depth, alternative and last atom. */
interface ScanState {
  depth: number;
  alternativeStart: number;
  atomStart: number;
}

/** The index after the token at `index`; it moves `state` past it. */
function tokenEnd(source: string, index: number, state: ScanState): number {
  const character = source.charAt(index);
  if (character === GROUP_START || character === GROUP_END) {
    state.depth += character === GROUP_START ? 1 : -1;
    return index + 1;
  }
  if (character === ALTERNATIVE && state.depth === 0) {
    state.alternativeStart = index + 1;
    return index + 1;
  }
  state.atomStart = index;
  if (character === CLASS_START) {
    return classEnd(source, index);
  }
  return index + (character === ESCAPE ? 2 : 1);
}

/** Every quantifier of a pattern's source, with the atom before it. */
function quantifiersOf(source: string): Quantified[] {
  const found: Quantified[] = [];
  const state: ScanState = { depth: 0, alternativeStart: 0, atomStart: 0 };
  for (let index = 0; index < source.length; ) {
    const quantifier = QUANTIFIER.exec(source.slice(index))?.[0];
    if (quantifier === undefined) {
      index = tokenEnd(source, index, state);
      continue;
    }
    const atom = source.slice(state.atomStart, index);
    found.push({ atom, quantifier, depth: state.depth, alternativeStart: state.alternativeStart });
    index += quantifier.length;
  }
  return found;
}

/** Whether the unbounded `quantified` run of `pattern` is one a try enters only at its start. */
function isGuardedRun(pattern: RegExp, quantified: Quantified): boolean {
  const guard = `(?<!${quantified.atom})`;
  return (
    pattern.global &&
    quantified.depth === 0 &&
    quantified.atom.startsWith(CLASS_START) &&
    pattern.source.startsWith(guard, quantified.alternativeStart)
  );
}

/**
 * The unbounded quantifiers of `pattern` that the rule refuses, each with its atom. Two in one
 * alternative are both refused, since the second could read again what the first gives back.
 */
export function unguardedRuns(pattern: RegExp): string[] {
  const unbounded = quantifiersOf(pattern.source).filter((quantified) =>
    UNBOUNDED.test(quantified.quantifier),
  );
  const isAloneInAlternative = (quantified: Quantified) =>
    unbounded.filter((other) => other.alternativeStart === quantified.alternativeStart).length ===
    1;
  return unbounded
    .filter(
      (quantified) => !(isAloneInAlternative(quantified) && isGuardedRun(pattern, quantified)),
    )
    .map((quantified) => `${quantified.atom}${quantified.quantifier}`);
}
