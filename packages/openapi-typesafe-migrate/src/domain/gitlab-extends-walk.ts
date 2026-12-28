import { appendAll } from "./list-append.js";
/** What one job of an extends walk says: an answer, or the jobs it extends, to read next. */
export type ExtendsStep<T> = { readonly answer: T } | { readonly parents: readonly string[] };

/** A job that says nothing and extends nothing. */
export const NO_PARENTS: ExtendsStep<never> = { parents: [] };

/**
 * The first answer of a depth-first walk from a GitLab CI job through the jobs it extends, the
 * last of them first, each job read once; `none` where no job answers. The walk keeps its jobs
 * on an explicit stack, so an extends chain of any length does not grow the call stack (ADR-048).
 */
export function firstExtended<T>(start: string, none: T, step: (job: string) => ExtendsStep<T>): T {
  const seen = new Set<string>();
  const stack = [start];
  for (let job = stack.pop(); job !== undefined; job = stack.pop()) {
    if (seen.has(job)) {
      continue;
    }
    seen.add(job);
    const said = step(job);
    if ("answer" in said) {
      return said.answer;
    }
    // Pushed in written order, so the last parent is read first.
    appendAll(stack, said.parents);
  }
  return none;
}

/** A job whose parents are being read, on the explicit stack of `ExtendsAnswers`. */
interface ParentsFrame {
  readonly job: string;
  /** The jobs it extends, the last first. */
  readonly parents: readonly string[];
  index: number;
}

const CYCLE = Symbol("cycle");

/**
 * The answers of `firstExtended` for every job of a file, each job read once: a job's answer is
 * its own, else the first of its parents' answers, the last parent first. Where no extends
 * cycle exists, a job skipped as seen in a walk has answered none in it, so that rule gives
 * the walk's answer, and a chain costs its length for all its jobs. A cycle (which GitLab
 * rejects) makes every later answer a walk of its own.
 */
export class ExtendsAnswers<T> {
  private readonly answers = new Map<string, T>();
  private isCyclic = false;
  private readonly none: T;
  private readonly step: (job: string) => ExtendsStep<T>;

  constructor(none: T, step: (job: string) => ExtendsStep<T>) {
    this.none = none;
    this.step = step;
  }

  answerOf(start: string): T {
    const found = this.isCyclic ? CYCLE : this.memoAnswer(start);
    if (found !== CYCLE) {
      return found;
    }
    this.isCyclic = true;
    return firstExtended(start, this.none, this.step);
  }

  private memoAnswer(start: string): T | typeof CYCLE {
    const open = new Set<string>();
    const stack: ParentsFrame[] = [];
    const opened = this.open(start, open);
    if (opened !== undefined) {
      stack.push(opened);
    }
    for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
      const next = this.readParents(frame, open);
      if (next === CYCLE) {
        return CYCLE;
      }
      if (next !== undefined) {
        stack.push(next);
        continue;
      }
      stack.pop();
      open.delete(frame.job);
    }
    return this.answers.get(start) as T;
  }

  /** A job's own answer, kept; or the frame that reads its parents. */
  private open(job: string, open: Set<string>): ParentsFrame | undefined {
    if (this.answers.has(job)) {
      return undefined;
    }
    const said = this.step(job);
    if ("answer" in said) {
      this.answers.set(job, said.answer);
      return undefined;
    }
    open.add(job);
    return { job, parents: [...said.parents].reverse(), index: 0 };
  }

  /**
   * Reads a frame's parents in order until one answers (the frame's answer is kept), or one
   * needs its own parents read first: its frame. A parent being read is a cycle.
   */
  private readParents(
    frame: ParentsFrame,
    open: Set<string>,
  ): ParentsFrame | typeof CYCLE | undefined {
    for (let parent = frame.parents[frame.index]; parent !== undefined; ) {
      if (open.has(parent)) {
        return CYCLE;
      }
      const opened = this.open(parent, open);
      if (opened !== undefined) {
        return opened;
      }
      const answer = this.answers.get(parent) as T;
      if (answer !== this.none) {
        this.answers.set(frame.job, answer);
        return undefined;
      }
      frame.index += 1;
      parent = frame.parents[frame.index];
    }
    this.answers.set(frame.job, this.none);
    return undefined;
  }
}
