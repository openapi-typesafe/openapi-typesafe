import { CallerPass } from "./caller-pass.js";
import type { AskedSlot } from "./caller-slots.js";
import type { CallerReach, ReachSummary } from "./caller-summary.js";
import type { BodyKey, GraphSource } from "./graph-calls.js";

/**
 * The calls of the project's runnable bodies with the words they pass (docs/architecture/
 * migrate-call-graph.md). Front-ends give the calls into each body; the graph answers, for a
 * body and the parameters its generator reads, what reaches them, in one pass for the project
 * (caller-pass.ts): each (body, slot) is read once, whichever generator asks first.
 */

/** The project's call graph, answered lazily; each (body, slot) state is read once. */
export class CallerGraph {
  private readonly pass: CallerPass;

  constructor(source: GraphSource) {
    this.pass = new CallerPass(source);
  }

  /**
   * What reaches the slots `slots` of `body`: the summary, and the sites and open edges no
   * earlier question listed, so each site's step is given once.
   */
  reachOf(body: BodyKey, slots: readonly AskedSlot[]): CallerReach {
    return this.pass.reach(body, slots);
  }

  /** The summary of what reaches the slots of a body, without listing its sites. */
  summaryOf(body: BodyKey, slots: readonly AskedSlot[]): ReachSummary {
    return this.pass.summary(body, slots);
  }
}
