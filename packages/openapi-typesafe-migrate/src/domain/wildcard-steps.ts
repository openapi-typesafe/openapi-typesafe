/**
 * A wildcard pattern as steps, matched against a whole text one character at a time. A regular
 * expression of a pattern with several runs (`*a*a*b`) backtracks: its time grows with the text
 * to the power of the runs. These steps keep the set of steps every character can reach, so the
 * time grows with the text times the steps.
 */
export type WildcardStep =
  /** One character that `accepts` takes. */
  | { readonly kind: "one"; readonly accepts: (char: string) => boolean }
  /** Any number of characters that `accepts` takes, none too. */
  | { readonly kind: "run"; readonly accepts: (char: string) => boolean }
  /** No character: the next character, if any, is not `char`. */
  | { readonly kind: "next-is-not"; readonly char: string };

/** Whether the step at `index` can be passed without taking a character, before `next`. */
function canSkip(step: WildcardStep | undefined, next: string | undefined): boolean {
  if (step === undefined) {
    return false;
  }
  return step.kind === "run" || (step.kind === "next-is-not" && next !== step.char);
}

/** The steps reached from `states` without taking a character, the states themselves too. */
function withSkips(
  steps: readonly WildcardStep[],
  states: ReadonlySet<number>,
  next: string | undefined,
): Set<number> {
  const reached = new Set(states);
  for (const index of reached) {
    if (canSkip(steps[index], next)) {
      reached.add(index + 1);
    }
  }
  return reached;
}

/** The steps reached from `states` by taking `char`. */
function afterChar(
  steps: readonly WildcardStep[],
  states: ReadonlySet<number>,
  char: string,
): Set<number> {
  const moved = new Set<number>();
  for (const index of states) {
    const step = steps[index];
    if (step !== undefined && step.kind !== "next-is-not" && step.accepts(char)) {
      moved.add(step.kind === "run" ? index : index + 1);
    }
  }
  return moved;
}

/** Whether the steps match the whole of `chars`, one character per item. */
export function matchesWhole(steps: readonly WildcardStep[], chars: readonly string[]): boolean {
  let states = withSkips(steps, new Set([0]), chars[0]);
  for (let index = 0; index < chars.length && states.size > 0; index++) {
    states = withSkips(steps, afterChar(steps, states, chars[index] as string), chars[index + 1]);
  }
  return states.has(steps.length);
}
