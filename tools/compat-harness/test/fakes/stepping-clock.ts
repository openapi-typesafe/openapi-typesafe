import type { MonotonicClock } from "../../src/application/ports.ts";

/** A MonotonicClock that moves on by `stepMs` at every reading, starting at 0. */
export function steppingClock(stepMs: number): MonotonicClock {
  let readings = 0;
  return () => stepMs * readings++;
}
