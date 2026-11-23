import { describe, expect, it } from "vitest";
import { describeComparisonCount, describeCount } from "../../src/cli/gate-lines.ts";

describe("gate lines", () => {
  it("describeCount with a gate count returns cases, named failures and timeouts", () => {
    const count = { caseCount: 5, failureCount: 2, timedOutCount: 1 };

    expect(describeCount(count, "regressions")).toBe("5 cases, 2 regressions, 1 timed out");
  });

  it("describeComparisonCount counts too slow cases and those left unmeasured by budget", () => {
    const count = {
      caseCount: 9,
      failureCount: 1,
      timedOutCount: 0,
      tooSlowCount: 3,
      budgetSkippedCount: 2,
    };

    expect(describeComparisonCount(count)).toBe(
      "9 cases, 1 mismatches, 0 timed out, 3 too slow (2 not re-measured: budget spent)",
    );
  });
});
