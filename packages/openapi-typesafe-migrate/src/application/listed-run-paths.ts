import { folderOf } from "../domain/command-folders.js";
import { globMatcher } from "../domain/glob-paths.js";
import { projectPathFrom } from "../domain/relative-references.js";
import { SCRIPT_FOLDER_MARK } from "../domain/shell-invocations/script-folder-paths.js";
import type { TextRunFile } from "../domain/text-run-files.js";

/** The project files that the words of commands name, for the readers of run files. */

const PATH_SEPARATOR = "/";
/** A word whose value the run gives, which names no file the tool can find. */
const EXPANDED_RE = /[$`{~]/;
/** A glob: the files it names are matched against the project's files. */
const GLOB_RE = /[*?[]/;

/** A word as a command writes it, and the folders it may be relative to. */
export type WrittenPlace = Pick<TextRunFile, "path" | "folder" | "written"> & {
  readonly folders?: readonly string[];
};

/** The project's files, and a glob's matches among them, each glob matched once. */
export interface ListedMatcher {
  readonly listed: ReadonlySet<string>;
  readonly matches: (glob: string) => readonly string[];
}

/** The matcher of the project's files `listed` (above). */
export function listedMatcher(listed: ReadonlySet<string>): ListedMatcher {
  return { listed, matches: globMatcher(listed) };
}

/**
 * The listed paths a word names: from the folder its text starts in (the file's own folder when
 * unknown), and from the folders the commands that hold it run in. A glob names the listed files
 * it matches; a path from the script's folder starts at the folder of the file that holds it.
 * Undefined where the word may name any file: the tool cannot see which.
 */
export function listedPaths(place: WrittenPlace, matcher: ListedMatcher): string[] | undefined {
  const isFromScript = place.written.startsWith(SCRIPT_FOLDER_MARK);
  const written = isFromScript
    ? place.written.slice(SCRIPT_FOLDER_MARK.length + PATH_SEPARATOR.length)
    : place.written;
  if (written === "*" || EXPANDED_RE.test(written)) {
    return undefined;
  }
  const folders = isFromScript
    ? [folderOf(place.path)]
    : [place.folder ?? folderOf(place.path), ...(place.folders ?? [])];
  return folders.flatMap((folder) => {
    const path = projectPathFrom(folder, written);
    if (path === undefined) {
      return [];
    }
    return GLOB_RE.test(path) ? matcher.matches(path) : matcher.listed.has(path) ? [path] : [];
  });
}
