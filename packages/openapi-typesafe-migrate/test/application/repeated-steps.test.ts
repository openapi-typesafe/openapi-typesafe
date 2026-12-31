import { describe, expect, it } from "vitest";
import { joinedSteps } from "../../src/application/repeated-steps.js";
import { renderReport } from "../../src/application/report.js";
import type { ManualStep } from "../../src/domain/migration-findings.js";
import { migrated } from "../support/makefile-projects.js";

const left = (location: string, word = "openapi-typescript"): ManualStep => ({
  kind: "old-name-left",
  location,
  word,
});

describe("joinedSteps", () => {
  it("joinedSteps makes steps that differ only in their line one step with all lines", () => {
    const steps = [left("a.go:8"), left("a.go:12", "./openapi-typescript"), left("a.go:10")];

    expect(joinedSteps(steps)).toEqual([
      left("a.go:8, 10"),
      left("a.go:12", "./openapi-typescript"),
    ]);
  });

  it("joinedSteps keeps steps at keys, and steps of another kind or file, apart", () => {
    const steps: ManualStep[] = [
      left("scripts.a"),
      left("scripts.b"),
      left("a.go:1"),
      left("b.go:1"),
      { kind: "versioned-command", location: "a.go:1" },
      { kind: "peer-dependency-renamed", name: "openapi-typesafe-fetch" },
    ];

    expect(joinedSteps(steps)).toEqual(steps);
  });

  it("renderReport prints one line for the repeated steps of a file", () => {
    const manualSteps = [left("a.go:8"), left("a.go:10")];
    const files = [{ path: "a.go", isChanged: false, changes: [], manualSteps }];

    const report = renderReport({ files, skipped: [], write: { kind: "dry-run" } });

    expect(report.split("\n").filter((line) => line.includes("still names"))).toEqual([
      expect.stringContaining("a.go:8, 10: still names"),
    ]);
  });
});

describe("migrateProject and recorded output", () => {
  const OUTPUT = "> app@1.0.0 gen\n> npx openapi-typescript a.yaml -o b.ts\n";

  it("migrateProject gives a log file no step", async () => {
    const { steps } = await migrated({ "docs/run.log": OUTPUT, "docs/run.txt": OUTPUT });

    expect(steps("docs/run.log")).toEqual([]);
    expect(steps("docs/run.txt")).not.toEqual([]);
  });

  it.each([
    [
      "a shell runs",
      { "gen.sh": "sh docs/run.log\n", "docs/run.log": "npx openapi-typescript a.yaml\n" },
    ],
    ["has a shebang", { "docs/run.log": "#!/bin/sh\nnpx openapi-typescript a.yaml\n" }],
  ])("migrateProject reads a log file that %s", async (_, project) => {
    const { files, stepsOf } = await migrated(project);

    const isRenamed = files.get("docs/run.log")?.includes("openapi-typesafe") === true;
    expect(isRenamed || stepsOf("docs/run.log").length > 0).toBe(true);
  });
});
