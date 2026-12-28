/**
 * Where an invocation runs the generator: the index of its program, and whether it is known to
 * run it, not only a variable that may (flag-places.ts). Its own module, so the caller steps
 * (graph-caller-steps.ts) and their entry (shell-callers.ts) share it without a cycle.
 */
export interface GeneratorRun {
  readonly program: number;
  readonly isKnown: boolean;
}
