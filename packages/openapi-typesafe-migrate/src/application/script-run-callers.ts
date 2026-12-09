import { namesOriginalPackage } from "../domain/package-names.js";
import { type CallerSite, callerSitesIn } from "../domain/shell-policy/script-run-flags.js";
import type { ScriptCallerSites } from "../domain/shell-policy/shell-effects.js";
import { isShellScriptPath, MANIFEST_FILE } from "./project-file-names.js";
import { lastSegment, type SegmentIndex, segmentIndex } from "./segment-index.js";

/**
 * The places of the project that run each shell script by its path, or call a function of it by
 * name, with what they pass (ADR-048, sixteenth and seventeenth reviews): `"gen": "sh gen.sh
 * -it"` in package.json, a recipe `sh gen.sh -it`, a CI step, `f -it` in a script that sources
 * the file. A script that passes on all its own words to the script (`sh gen.sh "$@"`) is
 * followed to the places that run it in turn, each script once. The generator's `$1` or `"$@"`
 * gets its step at those places. Only a script that names the generator and reads a parameter
 * needs them, so the project's files are read for them only then, once.
 */

/** A parameter that a script's commands read: `$1`, `"$@"`, `${2}`, `$*`. */
const PARAMETER_RE = /\$\{?[1-9@*]/;

/** What the sites are read from: the project's files and their texts. */
export interface RunCallerFiles {
  readonly project: ReadonlySet<string>;
  readonly texts: ReadonlyMap<string, string>;
  /** Reads the texts of the paths not read yet. */
  readonly read: (paths: readonly string[]) => Promise<void>;
}

/**
 * Whether a file is a manifest, whose scripts a runner may give more words (`npm run a -- -it`,
 * `pnpm a -it`): the words of a script that runs the generator's script are not all it passes.
 */
const isManifest = (path: string): boolean => lastSegment(path) === MANIFEST_FILE;

const NO_SITES: ScriptCallerSites = { runs: () => [], ofFunction: () => [] };

/** The sites that run the script at `path`, through the scripts that pass their words on. */
function runSitesOf(path: string, index: SegmentIndex, texts: ReadonlyMap<string, string>) {
  const sites: CallerSite[] = [];
  const visited = new Set([path]);
  const pending = [path];
  for (let script = pending.pop(); script !== undefined; script = pending.pop()) {
    const segment = lastSegment(script);
    for (const file of index.namingFiles(segment).filter((one) => one !== script)) {
      const found = callerSitesIn(texts.get(file) ?? "", file, segment).map((site) =>
        isManifest(file) ? { ...site, isKnown: false } : site,
      );
      sites.push(...found);
      if (
        found.some((site) => site.isForwarding) &&
        isShellScriptPath(file) &&
        !visited.has(file)
      ) {
        visited.add(file);
        pending.push(file);
      }
    }
  }
  return sites;
}

/** The sites of the scripts that name the generator and read a parameter (above). */
export async function scriptCallerSites(
  scripts: readonly string[],
  files: RunCallerFiles,
): Promise<(path: string) => ScriptCallerSites> {
  const isReader = (path: string) => {
    const text = files.texts.get(path) ?? "";
    return PARAMETER_RE.test(text) && namesOriginalPackage(text);
  };
  if (!scripts.some(isReader)) {
    return () => NO_SITES;
  }
  await files.read([...files.project]);
  const index = segmentIndex([...files.project], files.texts);
  const runs = new Map<string, readonly CallerSite[]>();
  const sitesOf = (path: string): ScriptCallerSites => ({
    runs: () => {
      const known = runs.get(path) ?? runSitesOf(path, index, files.texts);
      runs.set(path, known);
      return known;
    },
    ofFunction: (name) =>
      index
        .namingFiles(lastSegment(path))
        .filter((file) => file !== path)
        .flatMap((file) => callerSitesIn(files.texts.get(file) ?? "", file, name)),
  });
  return (path) => (isReader(path) ? sitesOf(path) : NO_SITES);
}
