import { graphComponents } from "./graph-components.js";

/**
 * Values that depend on other values of the same kind (a set whose value names other sets),
 * each worked out once. The keys a key depends on are read as a graph, whose strongly connected
 * components are worked out bottom-up (graph-components.ts), on a stack of their own rather than
 * the call stack, so a chain of any length is read whole and nothing deeper than a fixed count is
 * cut. A cycle (`A=$B` and `B=$A` in a loop) gives its least value where each of its keys joins
 * whole words of the others (`joinsWords`): the values that reach it from outside, joined
 * (`CycleJoin`), as the loop can only pass them round. Any other cycle gives undefined, which
 * its readers take as open.
 */

/** How the keys of a cycle that pass words round are worked out. */
export interface CycleJoin<Value> {
  /** Whether the value of `key` holds the values it reads as whole words only. */
  readonly joinsWords: (key: number) => boolean;
  /** The value that adds nothing: what a key of the cycle reads of the others at first. */
  readonly empty: Value;
  /** The values joined, as one value that holds the words of each. */
  readonly join: (values: readonly Value[]) => Value;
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
  /** How a cycle of keys that pass words round is read; without it any cycle is open. */
  readonly cycles?: CycleJoin<Value>;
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
    const dependencies = new Map<number, readonly number[]>();
    const targetsOf = (one: number): readonly number[] => {
      if (this.values.has(one)) {
        return [];
      }
      const found = dependencies.get(one) ?? this.dependent.dependencies(one);
      dependencies.set(one, found);
      return found;
    };
    for (const component of graphComponents([key], targetsOf).components) {
      const [first] = component;
      if (first !== undefined && !this.values.has(first)) {
        this.resolveComponent(component, targetsOf);
      }
    }
  }

  /** Works out the keys of one component, whose dependencies outside it are worked out. */
  private resolveComponent(
    component: readonly number[],
    targetsOf: (key: number) => readonly number[],
  ) {
    const [first] = component;
    const isCycle = component.length > 1 || targetsOf(first ?? 0).includes(first ?? 0);
    if (!isCycle) {
      const resolvedOf = (one: number) => this.values.get(one);
      this.values.set(first ?? 0, this.dependent.compute(first ?? 0, resolvedOf));
      return;
    }
    const members = new Set(component);
    const { cycles } = this.dependent;
    const isJoin = cycles !== undefined && component.every((one) => cycles.joinsWords(one));
    const inside = isJoin ? cycles.empty : undefined;
    const resolvedOf = (one: number) => (members.has(one) ? inside : this.values.get(one));
    const computed = component.map((one) => this.dependent.compute(one, resolvedOf));
    const joined =
      !isJoin || computed.includes(undefined) ? undefined : cycles.join(computed as Value[]);
    for (const one of component) {
      this.values.set(one, joined);
    }
  }
}
