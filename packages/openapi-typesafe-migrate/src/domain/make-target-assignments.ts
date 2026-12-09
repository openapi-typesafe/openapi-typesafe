import type { IndexedAssignment } from "./make-chains.js";
import { REFERENCE, readTarget } from "./make-prerequisites.js";

/**
 * The assignments of one name for some targets (`gen: export PATH := …`), found by the target
 * they name: a plain target looks up only those written for it and those whose targets are
 * patterns or references, so many targets with an assignment each cost linear work, not square
 * work. A target written with a reference reads them all. A written target is keyed by the name
 * make reads (`a\%b` names `a%b`), and a target is looked up by its rule's name as written, so an
 * escape is one more name, read in linear work (round 20, `%\%1.o:`).
 */

/** The name a written target without a pattern or a reference names, or undefined. */
function plainName(written: string): string | undefined {
  const { prefix, suffix } = readTarget(written);
  return suffix === undefined && !written.includes(REFERENCE) ? prefix : undefined;
}

export class TargetAssignments {
  private readonly all: IndexedAssignment[] = [];
  private readonly byTarget = new Map<string, IndexedAssignment[]>();
  private readonly others: IndexedAssignment[] = [];

  add(entry: IndexedAssignment): void {
    this.all.push(entry);
    const targets = entry.assignment.targets ?? [];
    const names = targets.map(plainName);
    if (names.includes(undefined)) {
      this.others.push(entry);
    }
    for (const name of new Set(names.flatMap((one) => one ?? []))) {
      const list = this.byTarget.get(name) ?? [];
      list.push(entry);
      this.byTarget.set(name, list);
    }
  }

  /** The assignments that may be for a rule's written `target`, in the order of the file. */
  candidates(target: string): readonly IndexedAssignment[] {
    // A pattern target (`%_1.o`) is named by a plain written target only as the same text, so
    // it looks up as a plain one does (ADR-048, twentieth review); a reference may read as any
    // name.
    if (target.includes(REFERENCE)) {
      return this.all;
    }
    const own = this.byTarget.get(plainName(target) ?? target) ?? [];
    if (this.others.length === 0) {
      return own;
    }
    const merged = new Map([...own, ...this.others].map((entry) => [entry.index, entry]));
    return [...merged.values()].sort((left, right) => left.index - right.index);
  }
}
