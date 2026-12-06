import { EVERY_FILE, isFileKey, isUnplainWord } from "../shell-invocations/data-destinations.js";
import type { KeyCopy } from "../source/embedded-script.js";

/**
 * What the shared pipelines of a make value do to the data the reader follows (ADR-048, step 5
 * review round 5): the keys they run and the keys they may copy one into another (`cp a b`, a
 * program the reader does not know). A use reads its own text with only the part of it that
 * meets the keys the use touches, so a use pays for the keys it touches, not for the length of
 * the value. The part is a group: the keys that runs and copies join, computed once per value.
 * Data flows join as sets in the reader (data-flow.ts), so a use that reads a key before the
 * stub gets the same result as a read of the whole value pasted there.
 */

/** The runs and copies of one group of keys that they join. */
export interface FlowGroup {
  readonly runs: readonly string[];
  readonly copies: readonly KeyCopy[];
}

/** The groups of a value's shared pipelines, by each key in them. */
export interface SharedFlow {
  readonly groups: ReadonlyMap<string, FlowGroup>;
  /** Every group, each once. */
  readonly all: readonly FlowGroup[];
  /** The groups with a key that may be any file (`isAnyFile`): any file a use touches meets them. */
  readonly anyFile: readonly FlowGroup[];
}

export const NO_FLOW: FlowGroup = { runs: [], copies: [] };

/** Whether a key may be any file: every file, or a file whose name is not known as written. */
export const isAnyFile = (key: string): boolean =>
  key === EVERY_FILE || (isFileKey(key) && isUnplainWord(key));

/** The root of a key in a union of keys, with the path to it shortened. */
function rootOf(parents: Map<string, string>, key: string): string {
  let root = key;
  for (let parent = parents.get(root); parent !== undefined && parent !== root; ) {
    root = parent;
    parent = parents.get(root);
  }
  for (let at = key; at !== root; ) {
    const next = parents.get(at) ?? root;
    parents.set(at, root);
    at = next;
  }
  return root;
}

/** The keys of runs and copies, each joined with those it is copied to or from. */
function rootsOf(runs: readonly string[], copies: readonly KeyCopy[]): Map<string, string> {
  const parents = new Map<string, string>();
  for (const key of [...runs, ...copies.flatMap(({ from, to }) => [from, to])]) {
    parents.set(key, parents.get(key) ?? key);
  }
  for (const { from, to } of copies) {
    parents.set(rootOf(parents, from), rootOf(parents, to));
  }
  return new Map([...parents.keys()].map((key) => [key, rootOf(parents, key)]));
}

/** The groups of the runs and copies of shared pipelines (above). */
export function sharedFlow(runs: readonly string[], copies: readonly KeyCopy[]): SharedFlow {
  const roots = rootsOf(runs, copies);
  const byRoot = new Map<string, { runs: string[]; copies: KeyCopy[] }>();
  const groupOf = (key: string) => {
    const root = roots.get(key) ?? key;
    const group = byRoot.get(root) ?? { runs: [], copies: [] };
    byRoot.set(root, group);
    return group;
  };
  for (const key of new Set(runs)) {
    groupOf(key).runs.push(key);
  }
  // A value that repeats a copy (`cp a b ; … ; cp a b`) joins it once: a use pays per distinct copy.
  const distinct = new Map(copies.map((copy) => [JSON.stringify([copy.from, copy.to]), copy]));
  for (const copy of distinct.values()) {
    groupOf(copy.from).copies.push(copy);
  }
  const groups = new Map([...roots].map(([key, root]) => [key, byRoot.get(root) as FlowGroup]));
  const all = [...byRoot.values()];
  const anyFile = [...new Set([...roots.keys()].filter(isAnyFile).map(groupOf))];
  return { groups, all, anyFile };
}

/**
 * The part of a value's flow that meets the keys a use touches: the group of each such key, the
 * groups with a key that may be any file when the use touches a file, and every group with a
 * file when the use touches a key that may be any file.
 */
export function joinedFlow(flow: SharedFlow, touched: ReadonlySet<string>): FlowGroup {
  if (flow.all.length === 0) {
    return NO_FLOW;
  }
  const keys = [...touched];
  const met = new Set(keys.flatMap((key) => flow.groups.get(key) ?? []));
  if (keys.some(isAnyFile)) {
    for (const group of flow.all) {
      met.add(group);
    }
  } else if (keys.some(isFileKey)) {
    for (const group of flow.anyFile) {
      met.add(group);
    }
  }
  return {
    runs: [...met].flatMap((group) => group.runs),
    copies: [...met].flatMap((group) => group.copies),
  };
}
