import type { ComparisonGateCount, GateCount } from "../application/use-cases/check-gate.ts";

/** The gate count of a command as one line: cases, failures (named by `failures`), timeouts. */
export function describeCount(count: GateCount, failures: string): string {
  return `${count.caseCount} cases, ${count.failureCount} ${failures}, ${count.timedOutCount} timed out`;
}

/** The gate count of a comparison as one line, with the cases that are too slow. */
export function describeComparisonCount(count: ComparisonGateCount): string {
  return `${describeCount(count, "mismatches")}, ${count.tooSlowCount} too slow`;
}
