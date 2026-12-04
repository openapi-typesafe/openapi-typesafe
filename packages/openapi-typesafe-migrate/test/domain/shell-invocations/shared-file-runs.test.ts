import { describe, expect, it } from "vitest";
import { PathTree } from "../../../src/domain/shell-invocations/path-tree.js";
import { SharedFileRuns } from "../../../src/domain/shell-invocations/shared-file-runs.js";

type Directory = string | undefined;

/** Whether a file written in `writtenIn` runs, after `runs` were added from `runIn`. */
function isRun(runs: readonly string[], runIn: Directory, written: string, writtenIn: Directory) {
  const paths = new PathTree();
  const later = new SharedFileRuns(paths);
  later.add(runs, runIn === undefined ? undefined : paths.resolve(runIn, undefined));
  return later.runs(
    written,
    writtenIn === undefined ? undefined : paths.resolve(writtenIn, undefined),
  );
}

describe("SharedFileRuns", () => {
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
  ] as const)("SharedFileRuns matches %s", (_, runs, runIn, written, writtenIn, expected) => {
    expect(isRun(runs, runIn, written, writtenIn)).toBe(expected);
  });
});

describe("SharedFileRuns and folders that join later", () => {
  // The answer for a folder is kept: a no must be asked again once a folder joins above it.
  it("SharedFileRuns asks again about a file under a folder that joins after a no", () => {
    const paths = new PathTree();
    const later = new SharedFileRuns(paths);
    const deep = paths.resolve("/a/b/c", undefined);
    later.add(["file:/x/*"], undefined);
    const before = later.runs("file:gen.sh", deep);

    later.add(["file:/a/*"], undefined);

    expect([before, later.runs("file:gen.sh", deep)]).toEqual([false, true]);
  });

  it("SharedFileRuns keeps a yes for a file under a folder", () => {
    const paths = new PathTree();
    const later = new SharedFileRuns(paths);
    const deep = paths.resolve("/a/b", undefined);
    later.add(["file:/a/*"], undefined);
    const first = later.runs("file:one.sh", deep);

    later.add(["file:/other/*"], undefined);

    expect([first, later.runs("file:two.sh", deep)]).toEqual([true, true]);
  });
});
