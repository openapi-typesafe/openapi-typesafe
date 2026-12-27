import type { OpenEdge } from "../closed-set.js";
import type { PassedFlags } from "../shell-policy/caller-arguments.js";
import { CallerPass } from "./caller-pass.js";
import { type ArgPiece, type Slot, slotKey } from "./caller-slots.js";
import type { CallerReach, ReachSummary } from "./caller-summary.js";

/**
 * The calls of the project's runnable bodies with the words they pass (docs/architecture/
 * migrate-call-graph.md). Front-ends give the calls into each body; the graph answers, for a
 * body and the parameters its generator reads, what reaches them, in one pass for the project
 * (caller-pass.ts): each (body, slot) is read once, whichever generator asks first.
 */

/** A runnable body: its kind and place (`script:gen.sh`, `function:lib.sh:f:12`). */
export type BodyKey = string & { readonly __body: unique symbol };

/** A call into a body. */
export interface GraphCall {
  /** The body the call is written in; undefined for a text that runs itself. */
  readonly from: BodyKey | undefined;
  /** The file the call is written in. */
  readonly path: string;
  /** Where the call starts in its text. */
  readonly at: number;
  /** `path:line` of the call, which its step names. */
  readonly location: string;
  readonly pieces: readonly ArgPiece[];
  /** Why the call may pass more than its pieces: a part the front-end did not read. */
  readonly edge?: OpenEdge | undefined;
  /** Old flags it gives in a part that is no piece (a `set` before a forward). */
  readonly passed?: PassedFlags | undefined;
  /**
   * Whether the call is sure to reach the body with its words alone: resolved to one body,
   * in a caller that reads its parameters only here.
   */
  readonly isSure: boolean;
  /** Whether the tool may rename the call's written words with the generator's name. */
  readonly isEditable: boolean;
}

/** What the front-ends tell the graph. */
export interface GraphSource {
  readonly callsInto: (body: BodyKey) => readonly GraphCall[];
  /** Why a body may be run by callers the project does not show, given its seen calls. */
  readonly entryOf: (body: BodyKey, calls: readonly GraphCall[]) => OpenEdge | undefined;
}

/** The project's call graph, answered lazily and once per (body, slot). */
export class CallerGraph {
  private readonly pass: CallerPass;
  private readonly reaches = new Map<string, CallerReach>();

  constructor(source: GraphSource) {
    this.pass = new CallerPass(source);
  }

  /**
   * What reaches the slots `slots` of `body`: the summary, and the sites and open edges no
   * earlier question listed, so each site's step is given once.
   */
  reachOf(body: BodyKey, slots: readonly Slot[]): CallerReach {
    const key = `${body}\u0000${slots.map(slotKey).join(",")}`;
    const known = this.reaches.get(key) ?? this.pass.reach(body, slots);
    this.reaches.set(key, known);
    return known;
  }

  /** The summary of what reaches the slots of a body, without listing its sites. */
  summaryOf(body: BodyKey, slots: readonly Slot[]): ReachSummary {
    return this.pass.summary(body, slots);
  }
}
