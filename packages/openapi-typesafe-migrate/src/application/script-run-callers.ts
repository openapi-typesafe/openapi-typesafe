import { namesOriginalPackage } from "../domain/package-names.js";
import { runFlagsIn } from "../domain/shell-policy/script-run-flags.js";
import { lastSegment, segmentIndex } from "./segment-index.js";

/**
 * The old flags that the project's runs of each shell script pass after its path (ADR-048,
 * sixteenth review): `"gen": "sh gen.sh -it"` in package.json, a recipe `sh gen.sh -it`, a CI
 * step `run: sh gen.sh -it`. A script whose generator reads `$1` or `"$@"` names them in its
 * step; anyone may run it with other words, so they are not renamed. Only a script that names
 * the generator and reads a parameter needs them, so the project's files are read for them only
 * then, once.
 */

/** A parameter that a script's commands read: `$1`, `"$@"`, `${2}`, `$*`. */
const PARAMETER_RE = /\$\{?[1-9@*]/;

/** What the run flags are read from: the project's files and their texts. */
export interface RunCallerFiles {
  readonly project: ReadonlySet<string>;
  readonly texts: ReadonlyMap<string, string>;
  /** Reads the texts of the paths not read yet. */
  readonly read: (paths: readonly string[]) => Promise<void>;
}

/** The old flags the project's runs pass to each of `scripts` (above), by its path. */
export async function scriptRunFlags(
  scripts: readonly string[],
  files: RunCallerFiles,
): Promise<(path: string) => readonly string[]> {
  const readers = scripts.filter((path) => {
    const text = files.texts.get(path) ?? "";
    return PARAMETER_RE.test(text) && namesOriginalPackage(text);
  });
  if (readers.length === 0) {
    return () => [];
  }
  await files.read([...files.project]);
  const index = segmentIndex([...files.project], files.texts);
  const byScript = new Map(
    readers.map((path) => {
      const segment = lastSegment(path);
      const naming = index.namingFiles(segment).filter((file) => file !== path);
      const flags = naming.flatMap((file) => runFlagsIn(files.texts.get(file) ?? "", segment));
      return [path, [...new Set(flags)]] as const;
    }),
  );
  return (path) => byScript.get(path) ?? [];
}
