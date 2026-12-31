import type { StopSignals } from "../../src/adapters/stop-signals/stop-signals.js";

/** Stop signals that a test sends itself: `stop` runs what was to be done before the end. */
export class ManualStopSignals implements StopSignals {
  readonly cleanUps: (() => void)[] = [];

  beforeStop(cleanUp: () => void): void {
    this.cleanUps.push(cleanUp);
  }

  stop(): void {
    for (const cleanUp of this.cleanUps) {
      cleanUp();
    }
  }
}
