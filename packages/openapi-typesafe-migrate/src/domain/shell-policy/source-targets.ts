import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { FoldersAt } from "./folder-timeline.js";
import { type SourceFolders, sourcedCandidates, sourcedPathWord } from "./source-paths.js";

/**
 * The file a source command reads (`. ./lib.sh`) and the folders it runs from there: the folders
 * the sourcing shell is in at the command, and `$0`'s, which a sourced file keeps. Both the reader
 * of a text's sources (shell-effects.ts) and the order the project's sourced files are read in
 * (sourced-scripts.ts) find the file this one way.
 */

/** A sourced file, and the folders it is read from. */
export interface SourceTarget {
  readonly path: string;
  readonly from: SourceFolders;
}

/** Where a sourcing text runs: its folders, and the one file a list of candidate paths names. */
export interface TargetSite extends SourceFolders {
  readonly fileOf: (candidates: readonly string[]) => string | undefined;
}

const ownFolderOf = ({ ownFolder }: SourceFolders) =>
  ownFolder === undefined ? {} : { ownFolder };

/** The file a source command reads, or undefined for a path that names no one file. */
export function sourceTarget(
  invocation: Invocation,
  site: TargetSite,
  foldersAt: FoldersAt,
): SourceTarget | undefined {
  const word = sourcedPathWord(invocation.words);
  const folders = foldersAt(word?.start ?? 0);
  if (word === undefined || folders === undefined) {
    return undefined;
  }
  const { zeroFolders } = site;
  const isMoved = site.isMoved === true || folders !== site.folders;
  const from = zeroFolders === undefined ? { folders, isMoved } : { folders, zeroFolders, isMoved };
  const candidates = sourcedCandidates(word, { ...from, ...ownFolderOf(site) });
  const path = candidates === undefined ? undefined : site.fileOf(candidates);
  return path === undefined ? undefined : { path, from };
}
