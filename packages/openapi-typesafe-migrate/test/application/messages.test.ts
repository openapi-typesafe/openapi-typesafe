import { describe, expect, it } from "vitest";
import {
  changeMessage,
  skippedMessage,
  writeFailedMessage,
} from "../../src/application/messages.js";
import type { FileProblem } from "../../src/application/ports.js";
import type { Change } from "../../src/domain/migration-findings.js";
import { commandRenamed } from "../support/proven-renames.js";

const CHANGES: readonly Change[] = [
  { kind: "dependency-renamed", field: "dependencies", from: "a", to: "b", spec: "^1.0.0" },
  { kind: "catalog-entry-renamed", catalog: "catalogs.legacy", from: "a", to: "b", spec: "1.0.0" },
  { kind: "package-name-renamed", location: "peerDependenciesMeta", from: "a", to: "b" },
  { kind: "import-renamed", field: "imports", from: "a/", to: "b/", target: "npm:/b@^1.0.0/" },
  { kind: "alias-renamed", field: "dependencies", name: "my-fetch", spec: "npm:b@^1.0.0" },
  commandRenamed("scripts.gen"),
  { kind: "flag-renamed", location: "scripts.gen", from: "-it", to: "--immutable" },
  { kind: "package-name-renamed", location: "ci.yml:4", from: "a", to: "b" },
  { kind: "specifier-renamed", line: 3, from: "a", to: "b" },
  { kind: "transform-rewritten", line: 7 },
  { kind: "declaration-removed", line: 2, name: "DATE" },
];

describe("changeMessage", () => {
  it("changeMessage describes every kind of change", () => {
    expect(CHANGES.map(changeMessage)).toMatchSnapshot();
  });

  it("changeMessage says a rename inside a variable's value rewrote that value", () => {
    const changes: readonly Change[] = [
      commandRenamed(".env:1", "GEN"),
      {
        kind: "flag-renamed",
        location: ".env:1",
        from: "-it",
        to: "--immutable",
        inValueOf: "GEN",
      },
    ];

    expect(changes.map(changeMessage)).toEqual([
      ".env:1: openapi-typescript → openapi-typesafe (value of GEN rewritten)",
      ".env:1: -it → --immutable (value of GEN rewritten)",
    ]);
  });
});

const PROBLEMS: readonly FileProblem[] = [
  { kind: "outside-root" },
  { kind: "not-utf-8" },
  { kind: "io-error", code: "EACCES" },
  { kind: "unfinished-write" },
];

describe("skippedMessage", () => {
  it("skippedMessage describes every reason a file was not read", () => {
    expect(PROBLEMS.map(skippedMessage)).toMatchSnapshot();
  });
});

describe("writeFailedMessage", () => {
  it("writeFailedMessage describes every reason a file was not written", () => {
    expect(PROBLEMS.map((problem) => writeFailedMessage("a.ts", problem))).toMatchSnapshot();
  });

  it("writeFailedMessage names the other file that stands in the way", () => {
    const problem = { kind: "io-error", code: "EPERM", blockedBy: "src/b.ts" } as const;

    expect(writeFailedMessage("src/a.ts", problem)).toBe(
      "Writing stopped: src/a.ts could not be written (EPERM at src/b.ts).",
    );
  });

  it.each([
    ["src", "the folder src"],
    [".", "the project folder"],
  ])("writeFailedMessage names the folder %s that takes no new file", (folder, name) => {
    const problem = { kind: "io-error", code: "EACCES", folder } as const;

    expect(writeFailedMessage("src/a.ts", problem)).toBe(
      `Writing stopped: src/a.ts could not be written (EACCES: ${name} takes no new file).`,
    );
  });
});
