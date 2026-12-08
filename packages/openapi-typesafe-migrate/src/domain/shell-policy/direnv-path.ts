import { findInvocations } from "../shell-invocations/invocation-finder.js";
import { type ProgramFolders, pathValueChange, type SearchPathChange } from "./search-path.js";

/**
 * What a direnv `.envrc` does to the PATH of the shells started in its folder and below: direnv
 * runs it in its folder and keeps the PATH it leaves (direnv stdlib: `PATH_add bin`,
 * `path_add PATH bin`; `export PATH=$PWD/bin:$PATH`). A script run from there finds the
 * generator's name in a folder it adds first, so a wrapper there, or a folder the tool cannot
 * read, gives the bare name a step (search-path.ts).
 */

const PATH_ADD = "PATH_add";
const PATH_ADD_TO = "path_add";
const PATH_NAME = "PATH";
const PATH_ASSIGNMENT = `${PATH_NAME}=`;
const ENTRY_SEPARATOR = ":";

/** The PATH values an `.envrc` writes: the folders of each `PATH_add`, each `PATH=` value. */
function envrcPathValues(text: string): string[] {
  return findInvocations(text).invocations.flatMap(({ words }) => {
    const [program, target, ...rest] = words.map((word) => word.value);
    if (program === PATH_ADD) {
      return [[target, ...rest].join(ENTRY_SEPARATOR)];
    }
    if (program === PATH_ADD_TO && target === PATH_NAME) {
      return [rest.join(ENTRY_SEPARATOR)];
    }
    return words
      .filter(({ value }) => value.startsWith(PATH_ASSIGNMENT))
      .map(({ value }) => value.slice(PATH_ASSIGNMENT.length));
  });
}

/**
 * What the PATH an `.envrc` in `folder` leaves does to the generator's bare name: a wrapper
 * first, an open folder, or nothing (undefined).
 */
export function envrcPathChange(
  text: string,
  folder: string,
  programs: ProgramFolders,
): SearchPathChange | undefined {
  const site = { folders: [folder], programs };
  const changes = envrcPathValues(text).map((value) => pathValueChange(value, site));
  if (changes.includes("wrapper")) {
    return "wrapper";
  }
  return changes.includes("open") ? "open" : undefined;
}
