import { describe, expect, it } from "vitest";
import { PathTree, pathText } from "../../../src/domain/shell-invocations/path-tree.js";

describe("PathTree", () => {
  it.each([
    ["an absolute path", "/app/gen.sh", undefined, "/app/gen.sh"],
    ["a relative path in a directory", "gen.sh", "/app", "/app/gen.sh"],
    ["`.` and empty segments", "./x//gen.sh", "/app", "/app/x/gen.sh"],
    ["`..`", "../gen.sh", "/app/sub", "/app/gen.sh"],
    ["`..` of the root", "/../gen.sh", undefined, "/gen.sh"],
    ["the root", "/", undefined, "/"],
  ])("resolve reads %s", (_, path, directory, expected) => {
    const paths = new PathTree();
    const from = directory === undefined ? undefined : paths.resolve(directory, undefined);

    const node = paths.resolve(path, from);

    expect(node === undefined ? undefined : pathText(node)).toBe(expected);
  });

  it("resolve gives no node for a relative path of an unknown directory", () => {
    expect(new PathTree().resolve("gen.sh", undefined)).toBeUndefined();
  });

  it("resolve gives one node for two spellings of one path", () => {
    const paths = new PathTree();

    expect(paths.resolve("/app/x/../gen.sh", undefined)).toBe(
      paths.resolve("/app/gen.sh", undefined),
    );
  });
});
