import type { WrittenPaths } from "./just-written-paths.js";
import { PathTree } from "./shell-invocations/path-tree.js";
import type { EmbeddedRead, FileSystems } from "./shell-policy/embedded-findings.js";
import type { EmbeddedScript } from "./source/embedded-script.js";
import { sourceOffset } from "./source/source-map.js";

/** The one file system that the recipes of a justfile share. */
const JUSTFILE_FILE_SYSTEM = "justfile";

/** The file systems of a justfile: one, in which the recipes run in any order. */
export const justfileSystems = (): FileSystems => ({
  paths: new PathTree(),
  copies: [],
  inAnyOrder: [JUSTFILE_FILE_SYSTEM],
});

/**
 * The scripts of the recipes, each in the file system of the justfile. A user runs any recipes
 * in any order (`just write run`), so their shells share one file system in any order: a file
 * that one recipe writes may run in any other (ADR-048, step 3 review round 3). A path that a
 * recipe parameter fills is read with the parameter's known values (just-written-paths.ts).
 */
export const recipeScriptReads = (
  scripts: readonly EmbeddedScript[],
  writtenPathsAt: (offset: number) => WrittenPaths,
): EmbeddedRead[] =>
  scripts.map((script) => ({
    script,
    fileSystem: JUSTFILE_FILE_SYSTEM,
    writtenPaths: writtenPathsAt(sourceOffset(script.map, 0)),
  }));
