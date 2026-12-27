import { describe, expect, it } from "vitest";
import { zeroFolders } from "../../src/application/zero-folders.js";

/**
 * The folders `$0` may name in a script: its own, and those of every script up its chains of
 * sourcers. Scripts that source each other in a cycle share their folders, and a CI file that
 * sources any script of a chain leaves `$0` unknown, so the chain gets no folder.
 */

/** Chains from a map of each script to the scripts that source it. */
function chainsOf(sourcers: Readonly<Record<string, readonly string[]>>, ciSourced: string[] = []) {
  return {
    sourcersOf: (path: string) => {
      const found = sourcers[path];
      return found === undefined ? undefined : new Set(found);
    },
    isCiSourced: (path: string) => ciSourced.includes(path),
  };
}

const sorted = (folders: readonly string[]): string[] => [...folders].sort();

describe("zeroFolders", () => {
  it("zeroFolders gives a script its own folder and its sourcers' folders up the chain", () => {
    const folders = zeroFolders(chainsOf({ "lib/x.sh": ["bin/run.sh"], "bin/run.sh": ["go.sh"] }));

    expect(sorted(folders("lib/x.sh"))).toEqual(["", "bin", "lib"]);
    expect(sorted(folders("bin/run.sh"))).toEqual(["", "bin"]);
  });

  it("zeroFolders gives every script of a cycle the folders of the whole cycle", () => {
    const chains = chainsOf({
      "a/x.sh": ["b/y.sh"],
      "b/y.sh": ["c/z.sh"],
      "c/z.sh": ["a/x.sh", "d/top.sh"],
      "e/leaf.sh": ["a/x.sh"],
    });
    const folders = zeroFolders(chains);

    expect(sorted(folders("e/leaf.sh"))).toEqual(["a", "b", "c", "d", "e"]);
    expect(sorted(folders("b/y.sh"))).toEqual(["a", "b", "c", "d"]);
    expect(sorted(folders("d/top.sh"))).toEqual(["d"]);
  });

  it("zeroFolders gives no folder to a cycle, and what it sources, where a CI file sources it", () => {
    const chains = chainsOf(
      { "a/x.sh": ["b/y.sh"], "b/y.sh": ["a/x.sh"], "e/leaf.sh": ["a/x.sh"], "f/own.sh": [] },
      ["b/y.sh"],
    );
    const folders = zeroFolders(chains);

    expect(folders("e/leaf.sh")).toEqual([]);
    expect(folders("a/x.sh")).toEqual([]);
    expect(folders("f/own.sh")).toEqual(["f"]);
  });

  it("zeroFolders reads two cycles joined by a script that sources both", () => {
    const chains = chainsOf({
      "a/x.sh": ["a/y.sh", "m/mid.sh"],
      "a/y.sh": ["a/x.sh"],
      "m/mid.sh": ["b/u.sh"],
      "b/u.sh": ["b/v.sh"],
      "b/v.sh": ["b/u.sh", "m/mid.sh"],
    });
    const folders = zeroFolders(chains);

    expect(sorted(folders("a/y.sh"))).toEqual(["a", "b", "m"]);
    expect(sorted(folders("b/u.sh"))).toEqual(["b", "m"]);
  });
});
