import type { IndexedAssignment } from "./make-chains.js";

/**
 * The assignments of one name for some targets (`gen: export PATH := …`), found by the target
 * they name: a plain target looks up only those written for it and those whose targets are
 * patterns or references, so many targets with an assignment each cost linear work, not square
 * work. A target written with a pattern or a reference reads them all.
 */

/** A written target that names one target by its text: no pattern, reference or escape. */
const NOT_PLAIN_RE = /[%$\\]/;
/** A target whose text may read as another name: a reference or an escape. */
const OPEN_TARGET_RE = /[$\\]/;

export class TargetAssignments {
  private readonly all: IndexedAssignment[] = [];
  private readonly byTarget = new Map<string, IndexedAssignment[]>();
  private readonly others: IndexedAssignment[] = [];

  add(entry: IndexedAssignment): void {
    this.all.push(entry);
    const targets = entry.assignment.targets ?? [];
    if (targets.some((written) => NOT_PLAIN_RE.test(written))) {
      this.others.push(entry);
    }
    for (const written of new Set(targets.filter((one) => !NOT_PLAIN_RE.test(one)))) {
      const list = this.byTarget.get(written) ?? [];
      list.push(entry);
      this.byTarget.set(written, list);
    }
  }

  /** The assignments that may be for `target`, in the order of the file. */
  candidates(target: string): readonly IndexedAssignment[] {
    // A pattern target (`%_1.o`) is named by a plain written target only as the same text, so
    // it looks up as a plain one does (ADR-048, twentieth review); a reference or an escape may
    // read as any name.
    if (OPEN_TARGET_RE.test(target)) {
      return this.all;
    }
    const own = this.byTarget.get(target) ?? [];
    if (this.others.length === 0) {
      return own;
    }
    const merged = new Map([...own, ...this.others].map((entry) => [entry.index, entry]));
    return [...merged.values()].sort((left, right) => left.index - right.index);
  }
}
