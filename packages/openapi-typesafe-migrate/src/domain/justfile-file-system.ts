import type { Finding, Locate } from "./argument-findings.js";
import { PathTree } from "./shell-invocations/path-tree.js";
import {
  type EmbeddedRead,
  embeddedFindings,
  type FileSystems,
} from "./shell-policy/embedded-findings.js";
import { heldProgramBlocks, readShells } from "./shell-policy/held-program-blocks.js";
import type { EmbeddedScript } from "./source/embedded-script.js";

/** The one file system that the recipes of a justfile share. */
const JUSTFILE_FILE_SYSTEM = "justfile";

/** The file systems of a justfile: one, in which the recipes run in any order. */
const justfileSystems = (): FileSystems => ({
  paths: new PathTree(),
  copies: [],
  inAnyOrder: [JUSTFILE_FILE_SYSTEM],
});

/**
 * The scripts of the recipes, each in the file system of the justfile. A user runs any recipes
 * in any order (`just write run`), so their shells share one file system in any order: a file
 * that one recipe writes may run in any other (ADR-048, step 3 review round 3). A path with an
 * interpolation (`cat > {{f}}`) may be any file: the user passes any value for a parameter or
 * a variable (`just write other.sh`, `just f=x write`), whatever its default.
 */
export const recipeScriptReads = (scripts: readonly EmbeddedScript[]): EmbeddedRead[] =>
  scripts.map((script) => ({ script, fileSystem: JUSTFILE_FILE_SYSTEM }));

/**
 * The findings of the shell texts of a justfile, in its file system (above). The recipe reads,
 * not the literals just gives a shell, are also read as any shell text for the values a line
 * sets and the programs it runs (`export G=… && bash child.sh`, value-readers.ts, round 28).
 */
export function recipeFindings(
  text: string,
  reads: readonly EmbeddedRead[],
  locate: Locate,
): Finding[] {
  const embedded = embeddedFindings(text, reads, locate, justfileSystems());
  const recipes = reads.filter((read) => read.fileSystem === JUSTFILE_FILE_SYSTEM);
  return heldProgramBlocks(embedded, text, locate, { shells: readShells(recipes) });
}
