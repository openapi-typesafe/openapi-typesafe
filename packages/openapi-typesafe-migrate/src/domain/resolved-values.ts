/**
 * Values that depend on other values of the same kind (a set whose value names other sets),
 * each worked out once. The values a key depends on are worked out first, on a stack of its own
 * rather than the call stack, so a chain of any length is read whole and nothing deeper than a
 * fixed count is cut. A key met again while it is still being worked out depends on itself (a
 * cycle, `A=$B` and `B=$A` in a loop): it gives undefined there, which its readers take as open.
 */

/** One key being worked out: the keys it depends on, and the next of them to look at. */
interface Frame {
  readonly key: number;
  readonly dependencies: readonly number[];
  next: number;
}

/** How the value of a key is worked out from the values of the keys it depends on. */
export interface Dependent<Value> {
  /** The keys whose values the value of `key` reads. */
  readonly dependencies: (key: number) => readonly number[];
  /** The value of `key`; `resolvedOf` gives those of its dependencies, undefined in a cycle. */
  readonly compute: (
    key: number,
    resolvedOf: (key: number) => Value | undefined,
  ) => Value | undefined;
}

/** The values of keys, each worked out once from those it depends on. */
export class ResolvedValues<Value> {
  private readonly dependent: Dependent<Value>;
  private readonly values = new Map<number, Value | undefined>();

  constructor(dependent: Dependent<Value>) {
    this.dependent = dependent;
  }

  /** The value of a key. */
  at(key: number): Value | undefined {
    if (!this.values.has(key)) {
      this.resolve(key);
    }
    return this.values.get(key);
  }

  private resolve(key: number): void {
    const active = new Set([key]);
    const stack: Frame[] = [this.frame(key)];
    const resolvedOf = (one: number) => this.values.get(one);
    for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
      const pending = this.nextPending(top, active);
      if (pending !== undefined) {
        active.add(pending);
        stack.push(this.frame(pending));
        continue;
      }
      this.values.set(top.key, this.dependent.compute(top.key, resolvedOf));
      active.delete(top.key);
      stack.pop();
    }
  }

  private frame(key: number): Frame {
    return { key, dependencies: this.dependent.dependencies(key), next: 0 };
  }

  /** The next key a frame depends on that is neither worked out nor being worked out. */
  private nextPending(frame: Frame, active: ReadonlySet<number>): number | undefined {
    while (frame.next < frame.dependencies.length) {
      const key = frame.dependencies[frame.next++] ?? 0;
      if (!this.values.has(key) && !active.has(key)) {
        return key;
      }
    }
    return undefined;
  }
}
