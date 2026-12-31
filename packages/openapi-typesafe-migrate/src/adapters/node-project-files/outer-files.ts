import { dirname, resolve } from "node:path";
import type { OuterFile } from "../../application/ports.js";
import { readUnlistedFile } from "./unlisted-files.js";

/**
 * The files of some names in the folders above the project, up to the root of its git repository
 * (`workTree`), the nearest folder first. Each is read as a file outside the listing: only a
 * regular file of a bounded size in that very folder. Nothing above the repository is read.
 */

const PARENT = "../";

/** The folders above `root` up to `workTree`, with the way to each from the root. */
function foldersAbove(root: string, workTree: string): { folder: string; prefix: string }[] {
  const above: { folder: string; prefix: string }[] = [];
  let folder = resolve(root);
  while (folder !== workTree && dirname(folder) !== folder) {
    folder = dirname(folder);
    above.push({ folder, prefix: PARENT.repeat(above.length + 1) });
  }
  return above;
}

/** The files named `names` above the project folder `root` (above). */
export async function readFilesAbove(
  root: string,
  workTree: string | undefined,
  names: readonly string[],
): Promise<OuterFile[]> {
  const folders = workTree === undefined ? [] : foldersAbove(root, workTree);
  const reads = await Promise.all(
    folders.flatMap(({ folder, prefix }) =>
      names.map(async (name) => ({
        path: `${prefix}${name}`,
        read: await readUnlistedFile(folder, name),
      })),
    ),
  );
  return reads.flatMap(({ path, read }) =>
    read.kind === "read" ? [{ path, text: read.text }] : [],
  );
}
