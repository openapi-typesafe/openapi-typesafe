import { describe, expect, it } from "vitest";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";
import { manualStepMessages } from "../../src/application/repeated-steps.js";
import { renderReport } from "../../src/application/report.js";
import type { ManualStep } from "../../src/domain/migration-findings.js";
import { migrated } from "../support/makefile-projects.js";

const left = (location: string, word = "openapi-typescript"): ManualStep => ({
  kind: "old-name-left",
  location,
  word,
});

const FILES: ReadonlySet<string> = new Set(["a.go", "b.go"]);

const inSource: ManualStep[] = [
  { kind: "command-string", line: 3, to: "npx openapi-typesafe a.yaml" },
  { kind: "options-not-inspected", line: 3 },
  { kind: "options-spread-not-inspected", line: 3 },
  { kind: "deep-import", line: 3, specifier: "b/x" },
  { kind: "cli-path-kept", line: 3, specifier: "b/x", flags: ["-t"] },
  { kind: "cli-path-open-words", line: 3, specifier: "b/x" },
  { kind: "old-package-import", line: 3, specifier: "../b/x", name: "b", to: "c" },
  { kind: "dynamic-specifier", line: 3, value: "b/", to: "c" },
  { kind: "string-names-package", line: 3, value: "b", to: "c" },
  { kind: "transform-not-rewritten", line: 3, reason: "not-a-function" },
  { kind: "legacy-callback", line: 3, callback: "postTransform" },
  { kind: "package-not-declared", line: 3, name: "b", installers: ["c"] },
];

describe("manualStepMessages", () => {
  it("manualStepMessages gives steps that differ only in their line one message", () => {
    const other = left("a.go:12", "./openapi-typescript");
    const steps = [left("a.go:8"), other, left("a.go:10"), left("a.go:10")];

    expect(manualStepMessages(steps, FILES)).toEqual([
      manualStepMessage(left("a.go:8, 10")),
      manualStepMessage(other),
    ]);
  });

  it.each(inSource)("manualStepMessages names all lines of repeated $kind steps", (step) => {
    const message = manualStepMessage(step);

    expect(manualStepMessages([step], FILES)).toEqual([message]);
    expect(manualStepMessages([step, { ...step, line: 9 } as ManualStep], FILES)).toEqual([
      message.replace("line 3:", "lines 3, 9:"),
    ]);
    expect(message.startsWith("line 3:")).toBe(true);
  });

  it("manualStepMessages keeps steps at keys, and steps of another kind or file, apart", () => {
    const steps: ManualStep[] = [
      left("scripts.a"),
      left("scripts.gen:1"),
      left("scripts.gen:2"),
      left("a.go:1"),
      left("b.go:1"),
      { kind: "versioned-command", location: "a.go:1" },
      { kind: "peer-dependency-renamed", name: "openapi-typesafe-fetch" },
    ];

    expect(manualStepMessages(steps, FILES)).toEqual(steps.map(manualStepMessage));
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

const OUTPUT = "> app@1.0.0 gen\n> npx openapi-typescript a.yaml -o b.ts\n";

/** The project that runs `run.log` with a command, by where the command stands. */
const RUNS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "make -f": { "a.sh": "make -f run.log\n" },
  "make --makefile= in another folder": { "a.sh": "make -C logs --makefile=run.log\n" },
  "$(MAKE) -f": { Makefile: "a:\n\t$(MAKE) -f run.log\n" },
  "docker build -f": { "a.sh": "sudo docker build --file run.log .\n" },
  "just -f": { "a.sh": "just -f run.log\n" },
  "parallel <": { "a.sh": "parallel -j4 < run.log\n" },
  "parallel -a": { "a.sh": "parallel -a run.log\n" },
  "xargs -a": { "a.sh": "xargs -a run.log -L1 npx\n" },
  "cat | parallel": { "a.sh": "cat run.log | parallel\n" },
  "a CI step": {
    ".github/workflows/ci.yml":
      "on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: make -f run.log\n",
  },
};

describe("migrateProject and recorded output", () => {
  it.each(Object.keys(RUNS))("migrateProject gives a log file run by %s its steps", async (run) => {
    const text = "a:\n\tnpx openapi-typescript a.yaml -it\n";
    const { stepsOf } = await migrated({ ...RUNS[run], "run.log": text, "logs/run.log": text });
    const path = run.includes("another folder") ? "logs/run.log" : "run.log";

    expect(stepsOf(path)).toContain("old-name-left");
  });

  it.each([
    "npx openapi-typescript a.yaml | tee run.log",
    "make 2>&1 > run.log",
    "docker logs -f app > run.log",
    "grep openapi-typescript run.log",
    "make -f other.mk; cat run.log",
  ])("migrateProject gives a log file no step for the command %s", async (command) => {
    const { steps } = await migrated({ "a.sh": `${command}\n`, "run.log": OUTPUT });

    expect(steps("run.log")).toEqual([]);
  });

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
