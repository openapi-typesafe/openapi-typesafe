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
    [
      "a file of no known path, where only a folder runs",
      ["file:/opt/*"],
      undefined,
      "file:$F",
      "/",
      true,
    ],
    ["a file of no known path, where nothing runs", [], undefined, "file:$F", "/", false],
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

/** File systems on one tree of paths, and a copy between two of them. */
function fileSystems(count: number) {
  const paths = new PathTree();
  const systems = Array.from({ length: count }, () => new SharedFileRuns(paths));
  const at = (path: string) => paths.resolve(path, undefined);
  const copy = (from: number, source: string, to: number, destination: string): void => {
    const into = { source: at(source), destination: at(destination), isIntoFolder: false };
    (systems[from] as SharedFileRuns).link(into, systems[to] as SharedFileRuns);
  };
  type Four = [SharedFileRuns, SharedFileRuns, SharedFileRuns, SharedFileRuns];
  return { systems: systems as Four, at, copy };
}

describe("SharedFileRuns and the copies that a run may come through", () => {
  it.each([
    [
      "a relative run of no known folder",
      (s: SharedFileRuns[]) => s[1]?.add(["file:gen.sh"], undefined),
    ],
    [
      "a run of a folder above the copy",
      (s: SharedFileRuns[]) => s[1]?.add(["file:/*"], undefined),
    ],
    [
      "a copy of no known paths from the copy",
      (s: SharedFileRuns[]) => {
        s[1]?.link(
          { source: undefined, destination: undefined, isIntoFolder: false },
          s[2] as SharedFileRuns,
        );
        s[2]?.add(["file:/srv/x.sh"], undefined);
      },
    ],
  ])("SharedFileRuns follows a copy into /opt to %s", (_, setUp) => {
    const { systems, copy } = fileSystems(3);
    copy(0, "/w", 1, "/opt");
    setUp(systems);

    expect(systems[0].runs("file:/w/gen.sh", undefined)).toBe(true);
  });

  it("SharedFileRuns follows a copy of a folder above the one a copy wrote", () => {
    const { systems, copy } = fileSystems(3);
    copy(0, "/w", 1, "/opt/w");
    copy(1, "/opt", 2, "/srv");
    systems[2].add(["file:/srv/w/gen.sh"], undefined);

    expect(systems[0].runs("file:/w/gen.sh", undefined)).toBe(true);
  });

  // A query that meets a link it follows already gets no answer there: what it learns on the
  // way is kept only when nothing was cut, so a later query from elsewhere asks again.
  it("SharedFileRuns asks again where an earlier query was cut", () => {
    const { systems, copy } = fileSystems(2);
    copy(0, "/x", 1, "/y");
    copy(1, "/y", 0, "/x/sub");
    systems[1].add(["file:/y/sub/gen.sh"], undefined);
    const first = systems[0].runs("file:/x/gen.sh", undefined);

    expect([first, systems[1].runs("file:/y/gen.sh", undefined)]).toEqual([false, true]);
  });

  // A cut below a sibling link must stay known above it: else the outer link keeps a no.
  it("SharedFileRuns keeps a cut past a later sibling link", () => {
    const { systems, copy } = fileSystems(4);
    copy(3, "/p", 0, "/a");
    copy(0, "/a", 1, "/b");
    copy(1, "/b", 3, "/p/sub");
    copy(1, "/b", 2, "/c");
    systems[2].add(["file:/c/other.sh"], undefined);
    systems[0].add(["file:/a/sub/gen.sh"], undefined);
    const first = systems[3].runs("file:/p/gen.sh", undefined);

    expect([first, systems[0].runs("file:/a/gen.sh", undefined)]).toEqual([false, true]);
  });

  // One copy per stage: a chain as long as the file must not use the call stack.
  // A stop for a hung run only: it takes 1 to 2 s on an idle machine and 5 to 10 s, past vitest's
  // default of 5 s, at a load of 30 to 45 on ten cores (2026-12-05).
  it("SharedFileRuns follows a chain of many copies", { timeout: 60_000 }, () => {
    const length = 20_000;
    const paths = new PathTree();
    const systems = Array.from({ length }, () => new SharedFileRuns(paths));
    const at = (path: string) => paths.resolve(path, undefined);
    systems.slice(1).forEach((target, index) => {
      const copy = {
        source: at(`/p${index}`),
        destination: at(`/p${index + 1}`),
        isIntoFolder: false,
      };
      (systems[index] as SharedFileRuns).link(copy, target);
    });
    systems.at(-1)?.add([`file:/p${length - 1}/f.sh`], undefined);

    expect(systems[0]?.runs("file:/p0/f.sh", undefined)).toBe(true);
  });
});
