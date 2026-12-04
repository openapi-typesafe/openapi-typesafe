import { describe, expect, it } from "vitest";
import { sharedFileRuns } from "../../../src/domain/shell-invocations/shared-file-runs.js";

type Directory = string | undefined;

/** Whether a file written in `writtenIn` runs, after `runs` were added from `runIn`. */
function isRun(runs: readonly string[], runIn: Directory, written: string, writtenIn: Directory) {
  const later = sharedFileRuns();
  later.add(runs, runIn);
  return later.runs(written, writtenIn);
}

describe("sharedFileRuns", () => {
  it.each([
    ["the same absolute path", ["file:/gen.sh"], undefined, "file:/gen.sh", undefined, true],
    ["another absolute path", ["file:/gen.sh"], undefined, "file:/app/gen.sh", undefined, false],
    [
      "a relative path in a known directory",
      ["file:/app/gen.sh"],
      undefined,
      "file:gen.sh",
      "/app",
      true,
    ],
    [
      "a relative run in a known directory",
      ["file:./gen.sh"],
      "/app",
      "file:/app/gen.sh",
      "/",
      true,
    ],
    ["a path with .. segments", ["file:../b/gen.sh"], "/a/c", "file:/a/b/gen.sh", undefined, true],
    ["a relative path in another directory", ["file:gen.sh"], "/app", "file:/gen.sh", "/", false],
    [
      "an unresolved written path by its last segment",
      ["file:/app/gen.sh"],
      undefined,
      "file:gen.sh",
      undefined,
      true,
    ],
    [
      "an unresolved run by its last segment",
      ["file:run/gen.sh"],
      undefined,
      "file:/x/gen.sh",
      "/",
      true,
    ],
    [
      "an unresolved path of another name",
      ["file:/app/gen.sh"],
      undefined,
      "file:other.sh",
      undefined,
      false,
    ],
    [
      "a file under a folder that runs",
      ["file:/hooks/*"],
      undefined,
      "file:/hooks/pre-commit",
      undefined,
      true,
    ],
    ["a file under the root folder", ["file:/*"], undefined, "file:/gen.sh", undefined, true],
    [
      "a file outside a folder that runs",
      ["file:/hooks/*"],
      undefined,
      "file:/gen.sh",
      undefined,
      false,
    ],
    [
      "an unresolved file and a folder that runs",
      ["file:/hooks/*"],
      undefined,
      "file:a.sh",
      undefined,
      true,
    ],
    ["any file after a run of any file", ["file:*"], undefined, "file:/gen.sh", undefined, true],
    [
      "any file after a folder of unknown place",
      ["file:hooks/*"],
      undefined,
      "file:/gen.sh",
      undefined,
      true,
    ],
    ["a key that is no file", ["file:*"], undefined, "variable:x", undefined, false],
    [
      "a key that is no file, before any run",
      ["file:/a"],
      undefined,
      "variable:a",
      undefined,
      false,
    ],
    ["a run key that is no file", ["variable:gen"], undefined, "file:gen", "/", false],
  ] as const)("sharedFileRuns matches %s", (_, runs, runIn, written, writtenIn, expected) => {
    expect(isRun(runs, runIn, written, writtenIn)).toBe(expected);
  });
});
