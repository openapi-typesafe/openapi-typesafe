/**
 * The last `ENV` of each name that the base of each Dockerfile stage ends with, through its own
 * bases (`FROM base`): what a stage's instructions read of a name before its own sets. The
 * stages form a tree by their bases (a base comes before the stages that start from it), which
 * one walk reads in depth-first order with a stack of sets for each name: on entering a stage
 * its last `ENV` of each name goes on top, on leaving it comes off, so the top is the answer
 * there. The answers kept are those of the names each stage reads, so the work and the memory
 * grow with the text, not with stages times names (a chain of 8000 stages).
 */

/** One stage as the walk reads it: its base, by index, or -1, and its last set of each name. */
export interface FinalsStage<Set> {
  readonly base: number;
  readonly lastEnv: ReadonlyMap<string, Set>;
  /** The names the stage's instructions and sets read. */
  readonly read: ReadonlySet<string>;
}

const NO_BASE = -1;

/** The stages that start from each stage, by index. */
function childrenOf<Set>(stages: readonly FinalsStage<Set>[]): number[][] {
  const children: number[][] = stages.map(() => []);
  stages.forEach(({ base }, index) => {
    if (base !== NO_BASE) {
      children[base]?.push(index);
    }
  });
  return children;
}

/** The sets of a stage put on, or taken off, the stacks of their names. */
function moveSets<Set>(stacks: Map<string, Set[]>, stage: FinalsStage<Set>, isEnter: boolean) {
  for (const [name, set] of stage.lastEnv) {
    const stack = stacks.get(name) ?? [];
    stacks.set(name, stack);
    if (isEnter) {
      stack.push(set);
    } else {
      stack.pop();
    }
  }
}

/** For each stage, the last `ENV` of each name it reads that its base ends with. */
export function baseFinals<Set>(stages: readonly FinalsStage<Set>[]): Map<string, Set>[] {
  const children = childrenOf(stages);
  const finals = stages.map(() => new Map<string, Set>());
  const stacks = new Map<string, Set[]>();
  // A stage index to enter, or its bitwise complement to leave.
  const pending = stages.flatMap(({ base }, index) => (base === NO_BASE ? [index] : []));
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const index = next < 0 ? ~next : next;
    const stage = stages[index] as FinalsStage<Set>;
    moveSets(stacks, stage, next >= 0);
    if (next < 0) {
      continue;
    }
    pending.push(~index);
    for (const child of children[index] ?? []) {
      finals[child] = topsOf(stacks, stages[child]?.read ?? new Set());
      pending.push(child);
    }
  }
  return finals;
}

/** The set on top of the stack of each name a stage reads, where there is one. */
function topsOf<Set>(stacks: Map<string, Set[]>, read: ReadonlySet<string>): Map<string, Set> {
  const tops = new Map<string, Set>();
  for (const name of read) {
    const top = stacks.get(name)?.at(-1);
    if (top !== undefined) {
      tops.set(name, top);
    }
  }
  return tops;
}
