/**
 * Work that has to be done before a signal ends the process (Ctrl+C, a stopped CI job, a closed
 * terminal): Node ends at once and runs no `finally`.
 */

const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
type StopSignal = (typeof STOP_SIGNALS)[number];

/** Runs what `beforeStop` was given when a signal stops the process, and then lets it stop. */
export interface StopSignals {
  /** `cleanUp` is synchronous: the process ends right after it. */
  beforeStop(cleanUp: () => void): void;
}

/** The part of Node's `process` that receives and sends signals. */
export interface SignalledProcess {
  readonly pid: number;
  once(signal: StopSignal, listener: () => void): unknown;
  kill(pid: number, signal: StopSignal): unknown;
}

/**
 * The stop signals of a process. The listener runs once, which gives the signal its default action
 * back, and sends the signal again, so the caller sees a process that the signal ended and not one
 * with an exit code of its own.
 */
export function createStopSignals(signalled: SignalledProcess): StopSignals {
  return {
    beforeStop(cleanUp) {
      for (const signal of STOP_SIGNALS) {
        signalled.once(signal, () => {
          cleanUp();
          signalled.kill(signalled.pid, signal);
        });
      }
    },
  };
}
