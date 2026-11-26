/**
 * A count of the steps a computation takes: characters scanned, loop turns, reads. Tests pass a
 * counting meter and check that the steps grow in line with the input, which a busy machine
 * cannot change as it changes a time. The generator itself passes NO_WORK_METER.
 */
export interface WorkMeter {
  add(steps: number): void;
}

/** The meter of a run that does not count. */
export const NO_WORK_METER: WorkMeter = { add: () => undefined };
