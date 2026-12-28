import { appendAll } from "../list-append.js";
import type { CommandScope } from "../shell-invocations/command-scopes.js";
import { type Timeline, valuesBetween } from "./reach-timelines.js";
import { ANY_FUNCTION, type CallEvent } from "./variable-events.js";

/**
 * The pieces of the walk of variable-reach.ts from a use in a function body to its calls: what
 * reaches every call of a body is read on an explicit stack of frames, one per body, so a chain
 * of functions of any length does not grow the call stack (ADR-048, the stack fix after round 19).
 */

export type FunctionScope = Extract<CommandScope, { readonly kind: "function" }>;

/** The sets that reach a use, or undefined where they are not known. */
export type Reached = readonly number[] | undefined;

/**
 * One step of the walk from a use: the sets it found, or, for a use in a function body that its
 * own sets do not give, those sets (`own`) waiting for what reaches every call of the body.
 */
export type WalkStep =
  | { readonly kind: "done"; readonly values: Reached }
  | { readonly kind: "calls"; readonly body: FunctionScope; readonly own: readonly number[] };

/** The read of what reaches the calls of one function, on the explicit stack of the walk. */
export interface CallsFrame {
  readonly key: string;
  readonly body: FunctionScope;
  readonly calls: readonly number[];
  index: number;
  values: number[] | undefined;
  /** The own sets of the call being read, which wait for the frame above this one. */
  waiting: readonly number[];
}

/** What reaches a function's calls: known (or being read, so unknown), or a frame to read. */
export type OpenedCalls =
  | { readonly kind: "known"; readonly values: Reached }
  | { readonly kind: "frame"; readonly frame: CallsFrame };

/** What reaches the calls of a body, then its own sets; unknown where the calls are. */
export const joined = (callers: Reached, own: readonly number[]): Reached =>
  callers === undefined ? undefined : [...callers, ...own];

/** Records one call's sets in a frame; an unknown call makes the whole frame unknown. */
export function takeCall(frame: CallsFrame, reached: Reached): void {
  frame.index += 1;
  if (reached === undefined) {
    frame.values = undefined;
    frame.index = frame.calls.length;
  } else if (frame.values !== undefined) {
    appendAll(frame.values, reached);
  }
}

const PENDING = "pending";

/** What the reading of calls needs of a text: its calls, its outside callers, the walk. */
export interface CallsReading {
  /** The offsets of the calls of a function of the text, the calls of any function too. */
  readonly calls: (name: string) => readonly number[];
  /** Whether the project's scripts call a function from outside the text, as known callers. */
  readonly isCalledOutside: (name: string) => boolean;
  /** The value given for a known outside caller, which may give a function's names any value. */
  readonly outside: readonly number[];
  readonly walk: (name: string, offset: number, body: FunctionScope | undefined) => WalkStep;
}

/** What reaches the calls of each function, read once per function and name. */
export class CallsReach {
  private readonly atCalls = new Map<string, Reached | typeof PENDING>();
  private readonly reading: CallsReading;

  constructor(reading: CallsReading) {
    this.reading = reading;
  }

  /**
   * What reaches every call of a function. A call in another function's body needs what reaches
   * that body's calls first: the frames of those reads sit on an explicit stack.
   */
  valuesAtCalls(name: string, body: FunctionScope): Reached {
    const first = this.openCalls(name, body);
    if (first.kind === "known") {
      return first.values;
    }
    const stack: CallsFrame[] = [first.frame];
    let finished: Reached;
    for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
      const above = this.readCalls(name, frame);
      if (above !== undefined) {
        stack.push(above);
        continue;
      }
      stack.pop();
      this.atCalls.set(frame.key, frame.values);
      finished = frame.values;
      const below = stack.at(-1);
      if (below !== undefined) {
        takeCall(below, joined(finished, below.waiting));
      }
    }
    return finished;
  }

  /** Reads a frame's calls in order until one needs another body's calls: that body's frame. */
  private readCalls(name: string, frame: CallsFrame): CallsFrame | undefined {
    const { body, calls } = frame;
    for (let call = calls[frame.index]; call !== undefined; call = calls[frame.index]) {
      const isOwn = call >= body.span.start && call < body.span.end;
      const step = this.reading.walk(name, call, isOwn ? body : undefined);
      if (step.kind === "done") {
        takeCall(frame, step.values);
        continue;
      }
      const opened = this.openCalls(name, step.body);
      if (opened.kind === "frame") {
        frame.waiting = step.own;
        return opened.frame;
      }
      takeCall(frame, joined(opened.values, step.own));
    }
    return undefined;
  }

  /** What reaches a function's calls if it is read or being read (unknown), else its frame. */
  private openCalls(name: string, body: FunctionScope): OpenedCalls {
    const key = `${body.span.start}:${name}`;
    const known = this.atCalls.get(key);
    if (known !== undefined || this.atCalls.has(key)) {
      return { kind: "known", values: known === PENDING ? undefined : known };
    }
    this.atCalls.set(key, PENDING);
    const { calls: callsOf, isCalledOutside, outside } = this.reading;
    const calls = callsOf(body.name);
    // Known callers outside the text give their values at the body's start; else the outside.
    const fromOutside = isCalledOutside(body.name) ? [...outside] : undefined;
    const values = calls.length === 0 ? fromOutside : [...(fromOutside ?? [])];
    return { kind: "frame", frame: { key, body, calls, index: 0, values, waiting: NO_CALLS } };
  }
}

const NO_CALLS: readonly number[] = [];

/** A use in a body that its own sets do not give: those sets, waiting for the body's calls. */
export function inFunction(timeline: Timeline, body: FunctionScope, until: number): WalkStep {
  const own = valuesBetween(timeline, body.span.start, until);
  return own === undefined ? { kind: "done", values: undefined } : { kind: "calls", body, own };
}
/**
 * The offsets of the calls of a function of the text, in order: its own, and those that may call
 * any function (`$f`), whose one list every function shares until a function's are read.
 */
export function callOffsets(calls: readonly CallEvent[]): (name: string) => readonly number[] {
  const offsets = new Map<CallEvent["callee"], number[]>();
  for (const { callee, at } of calls) {
    const named = offsets.get(callee) ?? [];
    named.push(at);
    offsets.set(callee, named);
  }
  const any = offsets.get(ANY_FUNCTION) ?? [];
  const merged = new Map<string, readonly number[]>();
  return (name) => {
    const own = offsets.get(name) ?? [];
    if (own.length === 0 || any.length === 0) {
      return own.length === 0 ? any : own;
    }
    const known = merged.get(name) ?? [...own, ...any].sort((left, right) => left - right);
    merged.set(name, known);
    return known;
  };
}
