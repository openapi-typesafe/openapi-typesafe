import type { MakeAssignment } from "./make-lines.js";
import type { OpenReason } from "./open-reasons.js";

/**
 * The values a Makefile variable can have, and how one assignment changes them: `=`, `:=` and
 * `!=` set a value, `+=` appends text to the one the variable has, `?=` sets one only when the
 * variable has none, and a plain assignment leaves a value that `override` or the command line
 * set (make-values.ts reads a whole file with them).
 */

/**
 * One part of a value: the text of an assignment, a value from outside the file (the
 * environment, an included file), the output of a shell command (`!=`), or the command line of
 * a sub-make, which is outside the file too.
 */
export type MakeSegment =
  | { readonly kind: "piece"; readonly index: number }
  | { readonly kind: "outside" }
  | { readonly kind: "computed" }
  | { readonly kind: "command-line" };

/** One value a variable can have: its parts in order, and whether a plain assignment leaves it. */
export interface MakeChain {
  readonly segments: readonly MakeSegment[];
  readonly isProtected: boolean;
}

/**
 * A value that `+=` makes: the value it appends to, and its own text last. The parts are listed
 * only when they are read, and then once, so many `+=` to one variable do not copy its growing
 * list at each append (the work would grow with the square of the appends).
 */
class AppendedChain implements MakeChain {
  #segments: readonly MakeSegment[] | undefined;
  #key: string | undefined;

  readonly previous: MakeChain;
  readonly last: MakeSegment;
  readonly isProtected: boolean;

  constructor(previous: MakeChain, last: MakeSegment, isProtected: boolean) {
    this.previous = previous;
    this.last = last;
    this.isProtected = isProtected;
  }

  get segments(): readonly MakeSegment[] {
    if (this.#segments === undefined) {
      // A loop, not a call per part: a chain is as long as the appends to one variable.
      const lasts: MakeSegment[] = [];
      let chain: MakeChain = this;
      for (; chain instanceof AppendedChain; chain = chain.previous) {
        lasts.push(chain.last);
      }
      this.#segments = [...chain.segments, ...lasts.reverse()];
    }
    return this.#segments;
  }

  /** The key of the parts, built on the key of the value it appends to. */
  get partsKey(): string {
    this.#key ??= `${partsKeyOf(this.previous)},${segmentKey(this.last)}`;
    return this.#key;
  }
}

const segmentKey = (segment: MakeSegment): string =>
  segment.kind === "piece" ? String(segment.index) : segment.kind;

/** The parts of a value as a key: equal for two values of the same parts. */
export const partsKeyOf = (chain: MakeChain): string =>
  chain instanceof AppendedChain ? chain.partsKey : chain.segments.map(segmentKey).join(",");

/** The last part of a value, read without listing its parts. */
export const lastSegment = (chain: MakeChain): MakeSegment | undefined =>
  chain instanceof AppendedChain ? chain.last : chain.segments.at(-1);

/** The value that `+=` appended to, to make `chain`; undefined for a value set otherwise. */
export const previousOf = (chain: MakeChain): MakeChain | undefined =>
  chain instanceof AppendedChain ? chain.previous : undefined;

export type MakeAlternatives = readonly MakeChain[];
export type MakeState = ReadonlyMap<string, MakeAlternatives>;

/**
 * The value of a variable that the file does not set: whatever comes from outside. Text appended
 * to it makes a new value, so a value is unset only while it is this one.
 */
export const UNSET_CHAIN: MakeChain = { segments: [{ kind: "outside" }], isProtected: false };
export const UNSET_VALUE: MakeAlternatives = [UNSET_CHAIN];
/** A value that make computes where the tool does not read it: by `$(eval …)` or `$(shell …)`. */
export const COMPUTED_CHAIN: MakeChain = { segments: [{ kind: "computed" }], isProtected: false };
/** A variable that a sub-make gets on its command line, which plain assignments leave. */
export const COMMAND_LINE_VALUE: MakeAlternatives = [
  { segments: [{ kind: "command-line" }], isProtected: true },
];

/**
 * The values of the names that callers set on the command line of a sub-make that reads the
 * file (`$(MAKE) gen FLAGS=-it`): the command-line value, or the file's own when make runs the
 * file without that caller.
 */
export const calledState = (names: Iterable<string>): MakeState =>
  new Map([...names].map((name) => [name, [...COMMAND_LINE_VALUE, UNSET_CHAIN]]));

/**
 * Whether a run may give a value text that the file does not write (file-variables.ts
 * `open`): a part from the environment, an unread include, a caller's command line, or a
 * computed one (`!=`, `$(shell …)`). `?=` keeps the value from outside, so its values hold one.
 */
export const isOpenChain = (chain: MakeChain): boolean =>
  chain.segments.some(({ kind }) => kind !== "piece");

/** Whether a run may give a value from make's command line or the environment. */
const isSetOutsideChain = (chain: MakeChain): boolean =>
  chain.segments.some(({ kind }) => kind === "outside" || kind === "command-line");

/**
 * Why the run may give the chains of a reference a value the file does not write: from make's
 * command line or the environment, or from a part the tool does not read; undefined for none.
 */
export function chainsOpenReason(chains: readonly MakeChain[]): OpenReason | undefined {
  if (chains.some(isSetOutsideChain)) {
    return "make-command-line";
  }
  return chains.some(isOpenChain) ? "unread-source" : undefined;
}

const APPEND = "+=";
const CONDITIONAL = "?=";
const SHELL = "!=";

/**
 * The values that one assignment makes of one value its variable has. Only an override changes
 * a protected value, and the value it makes stays protected.
 */
export function appliedChain(
  chain: MakeChain,
  assignment: MakeAssignment,
  index: number,
): MakeChain[] {
  if (chain.isProtected && !assignment.isOverride) {
    return [chain];
  }
  const isProtected = assignment.isOverride;
  const piece: MakeSegment = { kind: "piece", index };
  switch (assignment.operator) {
    case APPEND:
      return [new AppendedChain(chain, piece, isProtected)];
    case CONDITIONAL:
      return chain === UNSET_CHAIN ? [{ segments: [piece], isProtected }, chain] : [chain];
    case SHELL:
      return [{ segments: [{ kind: "computed" }], isProtected }];
    default:
      return [{ segments: [piece], isProtected }];
  }
}

/**
 * The values, each once by its parts. One value is unique as it is: its key is not built, so a
 * long chain of `+=` to one variable is never listed to be compared.
 */
export function uniqueChains(chains: readonly MakeChain[]): MakeChain[] {
  if (chains.length <= 1) {
    return [...chains];
  }
  const key = (chain: MakeChain): string => `${chain.isProtected}|${partsKeyOf(chain)}`;
  return [...new Map(chains.map((chain) => [key(chain), chain])).values()];
}

/** Whether a value ends with the text of the assignment at `index`. */
export function endsWith(chain: MakeChain, index: number): boolean {
  const last = lastSegment(chain);
  return last?.kind === "piece" && last.index === index;
}

/** An assignment with its place in the file's list, and whether a conditional holds it. */
export interface IndexedAssignment {
  readonly assignment: MakeAssignment;
  readonly index: number;
  readonly isConditional: boolean;
}

/** The values after `list` is applied in order; each records the values that end with it. */
export function appliedAll(
  start: MakeAlternatives,
  list: readonly IndexedAssignment[],
  endings: Map<number, MakeChain[]>,
): MakeAlternatives {
  let values = start;
  for (const { assignment, index, isConditional } of list) {
    const applied = values.flatMap((chain) => appliedChain(chain, assignment, index));
    const ending = applied.filter((chain) => endsWith(chain, index));
    endings.set(index, uniqueChains([...(endings.get(index) ?? []), ...ending]));
    values = uniqueChains(isConditional ? [...values, ...applied] : applied);
  }
  return values;
}
