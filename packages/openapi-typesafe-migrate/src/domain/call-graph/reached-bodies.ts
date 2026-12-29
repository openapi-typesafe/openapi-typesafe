import type { AskedSlot } from "./caller-slots.js";
import type { BodyKey, GraphCall } from "./graph-calls.js";

/**
 * The bodies whose callers' words reach a generator (docs/architecture/migrate-call-graph.md,
 * "Stage 3 as designed"), as the pass over the graph met them, for the check at the exit of a
 * plan: a call of one with an old flag that the graph did not read needs a step.
 */

/** A body whose words reach the generator of the body `owner`. */
export interface ReachedBody {
  readonly body: BodyKey;
  readonly owner: BodyKey;
  /** Each `path:line` where the graph read a call of the body, so its words are answered. */
  readonly readAt: ReadonlySet<string>;
}

/** A state of the pass: a body and the slot asked of it. */
interface MetState {
  readonly body: BodyKey;
  readonly asked: AskedSlot;
}

export class ReachedBodies {
  /** The states that a generator asked for, and the callers' states that each state reads. */
  private readonly questions = new Set<string>();
  private readonly states = new Map<string, MetState>();
  private readonly callers = new Map<string, readonly string[]>();
  private readonly read = new Map<BodyKey, Set<string>>();

  ask(key: string): void {
    this.questions.add(key);
  }

  /** Keeps the calls of a state and the states of the callers that forward words to it. */
  meet(key: string, state: MetState, calls: readonly GraphCall[], from: readonly string[]) {
    const { body } = state;
    this.states.set(key, state);
    const read = this.read.get(body) ?? new Set();
    for (const call of calls) {
      if (call.isShown !== true) {
        read.add(call.location);
      }
    }
    this.read.set(body, read);
    this.callers.set(key, from);
  }

  /** The bodies whose words reach a generator of a body that `isStart` accepts, each once. */
  reachedFrom(isStart: (body: BodyKey) => boolean): ReachedBody[] {
    const found = new Map<BodyKey, ReachedBody>();
    const seen = new Set<string>();
    const pending = [...this.questions].flatMap((key) => {
      const owner = this.states.get(key)?.body;
      return owner !== undefined && isStart(owner) ? [{ key, owner }] : [];
    });
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const { key, owner } = next;
      const state = this.states.get(key);
      // An old flag at the value of an option is no flag of the generator.
      if (state === undefined || seen.has(key) || !state.asked.isFlagPlace) {
        continue;
      }
      const { body } = state;
      seen.add(key);
      const readAt = this.read.get(body) ?? new Set<string>();
      found.set(body, found.get(body) ?? { body, owner, readAt });
      for (const caller of this.callers.get(key) ?? []) {
        pending.push({ key: caller, owner });
      }
    }
    return [...found.values()];
  }
}
