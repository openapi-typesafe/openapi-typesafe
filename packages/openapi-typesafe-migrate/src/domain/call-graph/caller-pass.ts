import type { OpenEdge } from "../closed-set.js";
import { appendAll } from "../list-append.js";
import {
  ALL_WORDS,
  type AskedSlot,
  type FilledForward,
  fillingOf,
  type SlotFilling,
  slotKey,
} from "./caller-slots.js";
import {
  type CallerReach,
  callSite,
  EMPTY_SUMMARY,
  joinSummaries,
  type LocatedEdge,
  type ReachedSite,
  type ReachSummary,
  siteSummary,
} from "./caller-summary.js";
import type { BodyKey, GraphCall, GraphSource } from "./graph-calls.js";

/**
 * The one pass over the states (body, slot, place) of the call graph (docs/architecture/
 * migrate-call-graph.md): Tarjan's algorithm with an explicit stack condenses them into strongly
 * connected components as questions reach them, and each component's summary is folded from its
 * own calls and the components it forwards from, once. A state that a question finished is
 * never read again, so all questions together cost the size of the graph.
 */

/**
 * The last position a slot keeps; a slot past it widens to all words, not exact. It bounds the
 * work only: offsets grow in a cycle (`f() { f "${@:2}"; }`), and the cap keeps a body at most
 * four times this many states (an `at` and a `from` slot, at a flag place or not). A rule by
 * position, not by the number of slots asked for, so the answer does not depend on the order of
 * the questions. Scripts that read past their sixteenth word are rare.
 */
const MAX_POSITION = 16;
/** The places of a state's key: where the generator takes a flag, or only a value. */
const FLAG_PLACE = "flag";
const VALUE_PLACE = "value";
/** The edge of a forward in a text that runs itself: its callers are not in the project. */
const ROOT_FORWARD: OpenEdge = "no-visible-caller";

/**
 * The site of a call whose written words fill a slot: a word whose literal parts rule out a flag
 * (`"$d/a.json"`) gives none the tool does not see (flag-places.ts).
 */
function filledSite(call: GraphCall, filling: SlotFilling, asked: AskedSlot): ReachedSite {
  const values = filling.written.flatMap((piece) => (piece.isFlagRuledOut ? [] : [piece.value]));
  const words = filling.written.flatMap((piece) => (piece.word === undefined ? [] : [piece.word]));
  return callSite(call, values, { words, isFlagPlace: asked.isFlagPlace });
}

/** A forward to the state of a caller, from the call that makes it. */
interface Successor {
  readonly key: string;
  readonly location: string;
  readonly isExact: boolean;
  readonly isSplit: boolean;
}

/** What a state reads of its own calls. */
interface StateFacts {
  readonly local: ReachSummary;
  readonly sites: readonly ReachedSite[];
  readonly opens: readonly LocatedEdge[];
  readonly entry: OpenEdge | undefined;
  readonly successors: readonly Successor[];
}

/** The frame of a state on the explicit stack of Tarjan's algorithm. */
interface Frame {
  readonly key: string;
  next: number;
}

export class CallerPass {
  private readonly source: GraphSource;
  private readonly facts = new Map<string, StateFacts>();
  private readonly states = new Map<string, { body: BodyKey; asked: AskedSlot }>();
  private readonly summaries = new Map<string, ReachSummary>();
  private readonly listed = new Set<string>();

  constructor(source: GraphSource) {
    this.source = source;
  }

  /** What reaches the slots of a body (CallerGraph.reachOf). */
  reach(body: BodyKey, slots: readonly AskedSlot[]): CallerReach {
    const states = slots.map((asked) => this.stateKey(body, asked));
    const starts = states.map(({ key }) => key);
    const summary = this.summaryOf(states);
    const entry = starts.map((key) => this.factsOf(key).entry).find((one) => one !== undefined);
    return { summary, entry, ...this.unlisted(starts) };
  }

  /** What reaches the slots of a body, listing no site (CallerGraph.summaryOf). */
  summary(body: BodyKey, slots: readonly AskedSlot[]): ReachSummary {
    return this.summaryOf(slots.map((asked) => this.stateKey(body, asked)));
  }

  /** The joined summary of the states, not exact where one of them is widened. */
  private summaryOf(states: readonly { key: string; isWidened: boolean }[]): ReachSummary {
    for (const { key } of states) {
      this.finish(key);
    }
    const summary = states.reduce(
      (joined, { key }) => joinSummaries(joined, this.summaries.get(key) ?? EMPTY_SUMMARY),
      EMPTY_SUMMARY,
    );
    const isWidened = states.some((state) => state.isWidened);
    return isWidened ? { ...summary, isExact: false } : summary;
  }

  /** The key of a state, its slot widened to all words past MAX_POSITION. */
  private stateKey(body: BodyKey, asked: AskedSlot): { key: string; isWidened: boolean } {
    const isWidened = asked.slot.position > MAX_POSITION;
    const slot = isWidened ? ALL_WORDS : asked.slot;
    const place = asked.isFlagPlace ? FLAG_PLACE : VALUE_PLACE;
    const key = `${body}\u0000${slotKey(slot)}\u0000${place}`;
    this.states.set(key, { body, asked: { slot, isFlagPlace: asked.isFlagPlace } });
    return { key, isWidened };
  }

  /** The facts of a state, read once from the calls into its body. */
  private factsOf(key: string): StateFacts {
    const known = this.facts.get(key);
    if (known !== undefined) {
      return known;
    }
    const { body, asked } = this.states.get(key) as { body: BodyKey; asked: AskedSlot };
    const calls = this.source.callsInto(body);
    const read = calls.map((call) => this.callFacts(call, asked));
    const facts: StateFacts = {
      local: read.reduce((joined, one) => joinSummaries(joined, one.local), EMPTY_SUMMARY),
      sites: read.flatMap((one) => one.sites),
      opens: read.flatMap((one) => one.opens),
      // Callers the project does not show give no flag the tool sees, so only a flag place
      // asks for them.
      entry: asked.isFlagPlace ? this.source.entryOf(body, calls) : undefined,
      successors: read.flatMap((one) => one.successors),
    };
    this.facts.set(key, facts);
    return facts;
  }

  /** What one call gives a slot: its site, its open part, and its forwards. */
  private callFacts(call: GraphCall, asked: AskedSlot) {
    const filling = fillingOf(call.pieces, asked.slot);
    // A text that runs itself forwards words of callers the project does not show.
    const isRootForward = call.from === undefined && filling.forwards.length > 0;
    const callEdge = call.edge ?? (isRootForward ? ROOT_FORWARD : undefined);
    const edge = asked.isFlagPlace ? callEdge : undefined;
    const isFilled = filling.written.length > 0 || call.passed !== undefined;
    // An open part of a call reaches every slot; where the call fills one, its site names it.
    const opens: LocatedEdge[] =
      edge === undefined || isFilled ? [] : [{ location: call.location, edge }];
    const sites = isFilled ? [filledSite({ ...call, edge }, filling, asked)] : [];
    const isReached = isFilled || filling.forwards.length > 0;
    let local = sites.reduce(
      (joined, site) => joinSummaries(joined, siteSummary(site, filling.isExact)),
      opens.length === 0 ? EMPTY_SUMMARY : { ...EMPTY_SUMMARY, open: opens[0] },
    );
    local = isReached ? { ...local, isSure: local.isSure && call.isSure } : local;
    const { from } = call;
    const successors =
      from === undefined
        ? []
        : filling.forwards.map((forward) =>
            this.successor({ from, location: call.location, asked }, forward, filling),
          );
    return { local, sites, opens, successors };
  }

  /**
   * The state of the caller `from` that a forward of a call at `location` reads, asked at the
   * place its callee's slot is asked.
   */
  private successor(
    call: { readonly from: BodyKey; readonly location: string; readonly asked: AskedSlot },
    forward: FilledForward,
    filling: SlotFilling,
  ): Successor {
    const { from, location, asked } = call;
    const caller = { slot: forward.slot, isFlagPlace: asked.isFlagPlace };
    const { key, isWidened } = this.stateKey(from, caller);
    const isExact = filling.isExact && !isWidened;
    return { key, location, isExact, isSplit: forward.isSplit };
  }

  /** Runs Tarjan's algorithm from a state unless an earlier question finished it. */
  private finish(start: string): void {
    if (this.summaries.has(start)) {
      return;
    }
    const index = new Map<string, number>();
    const low = new Map<string, number>();
    const onStack = new Set<string>();
    const stack: string[] = [];
    const frames: Frame[] = [{ key: start, next: 0 }];
    const enter = (key: string) => {
      index.set(key, index.size);
      low.set(key, index.size - 1);
      stack.push(key);
      onStack.add(key);
    };
    enter(start);
    while (frames.length > 0) {
      const frame = frames.at(-1) as Frame;
      const successors = this.factsOf(frame.key).successors;
      const successor = successors[frame.next];
      frame.next += 1;
      if (successor !== undefined) {
        this.visit(frame.key, successor.key, { index, low, onStack, frames, enter });
        continue;
      }
      frames.pop();
      const parent = frames.at(-1);
      if (parent !== undefined) {
        low.set(parent.key, Math.min(low.get(parent.key) ?? 0, low.get(frame.key) ?? 0));
      }
      if (low.get(frame.key) === index.get(frame.key)) {
        this.close(frame.key, stack, onStack);
      }
    }
  }

  /** Steps from a state to a successor: enters it, or lowers the state's link. */
  private visit(
    from: string,
    to: string,
    walk: {
      index: Map<string, number>;
      low: Map<string, number>;
      onStack: Set<string>;
      frames: Frame[];
      enter: (key: string) => void;
    },
  ): void {
    if (this.summaries.has(to)) {
      return;
    }
    if (!walk.index.has(to)) {
      walk.enter(to);
      walk.frames.push({ key: to, next: 0 });
      return;
    }
    if (walk.onStack.has(to)) {
      walk.low.set(from, Math.min(walk.low.get(from) ?? 0, walk.index.get(to) ?? 0));
    }
  }

  /** Pops a finished component and folds its summary (above). */
  private close(root: string, stack: string[], onStack: Set<string>): void {
    const members: string[] = [];
    for (let key = stack.pop(); key !== undefined; key = stack.pop()) {
      onStack.delete(key);
      members.push(key);
      if (key === root) {
        break;
      }
    }
    const inside = new Set(members);
    let summary = EMPTY_SUMMARY;
    for (const member of members) {
      const facts = this.factsOf(member);
      summary = joinSummaries(summary, facts.local);
      for (const successor of facts.successors) {
        summary = joinSummaries(summary, this.through(successor, inside));
      }
    }
    for (const member of members) {
      this.summaries.set(member, summary);
    }
  }

  /** What a forward gives its callee: the caller's summary, and the caller's own entry edge. */
  private through(successor: Successor, inside: ReadonlySet<string>): ReachSummary {
    const isInside = inside.has(successor.key);
    const caller = isInside ? EMPTY_SUMMARY : (this.summaries.get(successor.key) ?? EMPTY_SUMMARY);
    const entry = this.factsOf(successor.key).entry;
    const open = entry === undefined ? caller.open : { location: successor.location, edge: entry };
    return {
      ...caller,
      open: caller.open ?? open,
      isCyclic: caller.isCyclic || isInside,
      isSplit: caller.isSplit || successor.isSplit,
      isExact: caller.isExact && successor.isExact,
    };
  }

  /** The sites and edges of the states a question reaches that no earlier one listed. */
  private unlisted(starts: readonly string[]) {
    const sites: ReachedSite[] = [];
    const opens: LocatedEdge[] = [];
    const pending = starts.filter((key) => !this.listed.has(key));
    for (const key of pending) {
      this.listed.add(key);
    }
    for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
      const facts = this.factsOf(key);
      appendAll(sites, facts.sites);
      appendAll(opens, facts.opens);
      for (const successor of facts.successors) {
        const entry = this.factsOf(successor.key).entry;
        if (entry !== undefined) {
          opens.push({ location: successor.location, edge: entry });
        }
        if (!this.listed.has(successor.key)) {
          this.listed.add(successor.key);
          pending.push(successor.key);
        }
      }
    }
    return { sites, opens };
  }
}
