import type { CalledMakefiles } from "../domain/make-calls.js";
import { namesOriginalPackage } from "../domain/package-names.js";
import type { ProjectFiles } from "./ports.js";

/**
 * The Makefiles' includes the links are read from (called-makefiles.ts `ProjectMakefiles`),
 * named here so this file does not import the module that reads them.
 */
interface IncludingMakefiles extends Pick<CalledMakefiles, "readersOf"> {
  readonly includedFiles: ReadonlySet<string>;
}

/**
 * Files that make or Compose read as one: a Makefile and the files it includes, however deep,
 * and the Compose files that may merge (a folder's files, an include and the file it names, a
 * service's `extends` and the file it names). A file that names no old package is still read
 * when a file linked to it does, through any chain of links: the flags in `$(GEN) api.yaml -it`
 * are the generator's when an included file sets `GEN`, and a Compose override's `command` runs
 * with the base file's entrypoint. Each file is still changed only where its own text is known
 * to run the generator; elsewhere a manual step names it.
 */

/** Two project files that one make or Compose run reads together. */
export type FileLink = readonly [string, string];

/** The links between a Makefile that make runs and each file it includes. */
export const makefileLinks = (makefiles: IncludingMakefiles): FileLink[] =>
  [...makefiles.includedFiles].flatMap((file) =>
    makefiles.readersOf(file).map((reader): FileLink => [reader, file]),
  );

/**
 * The files linked to each other, through any chain of links, as groups. The smaller group is
 * moved into the larger one, so a Makefile that includes thousands of files is not copied again
 * for each of them.
 */
function linkedGroups(links: readonly FileLink[]): Set<string>[] {
  const groupOf = new Map<string, Set<string>>();
  const groupFor = (path: string): Set<string> => {
    const group = groupOf.get(path) ?? new Set([path]);
    groupOf.set(path, group);
    return group;
  };
  for (const [left, right] of links) {
    const first = groupFor(left);
    const second = groupFor(right);
    const [larger, smaller] = first.size >= second.size ? [first, second] : [second, first];
    for (const path of first === second ? [] : smaller) {
      larger.add(path);
      groupOf.set(path, larger);
    }
  }
  return [...new Set(groupOf.values())];
}

/** Whether the text of a listed file names an old package; false when it cannot be read. */
async function namesOldPackage(path: string, files: ProjectFiles): Promise<boolean> {
  const read = await files.read(path);
  return read.kind === "read" && namesOriginalPackage(read.text);
}

/**
 * The files linked to a file that names an old package, which are migrated whatever they name.
 * The files of `unknownLinks` are linked to files the tool does not read (a Makefile's include
 * of a variable without a known value, or of a missing file), which may run the generator, so
 * they and the files linked to them are migrated too.
 */
export async function filesLinkedToOldNames(
  links: readonly FileLink[],
  files: ProjectFiles,
  unknownLinks: ReadonlySet<string> = new Set(),
): Promise<ReadonlySet<string>> {
  const found = new Set<string>();
  const alone = [...unknownLinks].map((path): FileLink => [path, path]);
  for (const group of linkedGroups([...links, ...alone])) {
    let isNamed = [...group].some((path) => unknownLinks.has(path));
    for (const path of group) {
      isNamed ||= await namesOldPackage(path, files);
    }
    for (const path of isNamed ? group : []) {
      found.add(path);
    }
  }
  return found;
}
