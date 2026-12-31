import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import {
  createStopSignals,
  type SignalledProcess,
} from "../../src/adapters/stop-signals/stop-signals.js";

const PID = 42;

/** A process that records what happens to it, and has its listeners as Node's has. */
class RecordedProcess extends EventEmitter implements SignalledProcess {
  readonly pid = PID;
  readonly events: string[] = [];

  kill(pid: number, signal: string): void {
    this.events.push(`${signal} to ${pid}, ${this.listenerCount(signal)} listeners left`);
  }
}

describe("createStopSignals", () => {
  it.each(["SIGINT", "SIGTERM", "SIGHUP"])(
    "beforeStop on %s cleans up and sends the signal again without a listener",
    (signal) => {
      const signalled = new RecordedProcess();
      createStopSignals(signalled).beforeStop(() => signalled.events.push("cleaned up"));

      signalled.emit(signal);

      expect(signalled.events).toEqual(["cleaned up", `${signal} to ${PID}, 0 listeners left`]);
    },
  );

  it("beforeStop does nothing while no signal comes", () => {
    const signalled = new RecordedProcess();

    createStopSignals(signalled).beforeStop(() => signalled.events.push("cleaned up"));

    expect(signalled.events).toEqual([]);
  });
});
