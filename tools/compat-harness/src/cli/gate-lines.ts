import type { ComparisonGateCount, GateCount } from "../application/use-cases/check-gate.ts";

/** The gate count of a command as one line: cases, failures (named by `failures`), timeouts. */
export function describeCount(count: GateCount, failures: string): string {
  const { caseCount, failureCount, timedOutCount } = count;
  return `${caseCount} cases, ${failureCount} ${failures}, ${timedOutCount} timed out`;
}

/**
 * The gate count of a comparison as one line, with the cases that are too slow and, of those, the
 * ones that fail without a second run because the re-measurement budget was spent.
 */
export function describeComparisonCount(count: ComparisonGateCount): string {
  const unmeasured = `${count.budgetSkippedCount} not re-measured: budget spent`;
  return `${describeCount(count, "mismatches")}, ${count.tooSlowCount} too slow (${unmeasured})`;
}
