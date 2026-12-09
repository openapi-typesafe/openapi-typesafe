import { namesOriginalPackage } from "../domain/package-names.js";
import { scriptCaller } from "../domain/package-script-sites.js";
import { type CallerSite, callerSitesIn } from "../domain/shell-policy/script-run-flags.js";
import type { ScriptCallerSites } from "../domain/shell-policy/shell-effects.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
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
  /** The commands of the project, which run its package.json scripts. */
  readonly commandIndex?: (() => Promise<ProjectCommandIndex>) | undefined;
}

/**
 * The places that run the scripts of a manifest that run `segment` (`"a": "sh gen.sh"`): the
 * package manager appends their words to the script's command (package-script-sites.ts).
 */
function manifestScriptSites(file: string, segment: string, index: ProjectCommandIndex) {
  const scripts = [...(index.manifests.get(file) ?? [])];
  return scripts
    .filter(([, text]) => callerSitesIn(text, file, segment).length > 0)
    .flatMap(([name]) => index.calls.callers(file, name))
    .map((call) => scriptCaller(call).site);
}

/**
 * Whether a file is a manifest, whose scripts a runner may give more words (`npm run a -- -it`,
 * `pnpm a -it`): the words of a script that runs the generator's script are not all it passes.
 */
const isManifest = (path: string): boolean => lastSegment(path) === MANIFEST_FILE;

/** The texts the run sites are read from, and the project's commands where read. */
interface RunSiteFiles {
  readonly texts: ReadonlyMap<string, string>;
  readonly commands: ProjectCommandIndex | undefined;
}

const NO_SITES: ScriptCallerSites = { runs: () => [], ofFunction: () => [] };

/** The sites that run the script at `path`, through the scripts that pass their words on. */
function runSitesOf(path: string, index: SegmentIndex, files: RunSiteFiles) {
  const { texts, commands } = files;
  const sites: CallerSite[] = [];
  const visited = new Set([path]);
  const pending = [path];
  for (let script = pending.pop(); script !== undefined; script = pending.pop()) {
    const segment = lastSegment(script);
    for (const file of index.namingFiles(segment).filter((one) => one !== script)) {
      const found = callerSitesIn(texts.get(file) ?? "", file, segment).map((site) =>
        isManifest(file) ? { ...site, isKnown: false } : site,
      );
      const called = isManifest(file) && commands !== undefined;
      sites.push(...found, ...(called ? manifestScriptSites(file, segment, commands) : []));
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
  const commands = await files.commandIndex?.();
  const siteFiles = { texts: files.texts, commands };
  const runs = new Map<string, readonly CallerSite[]>();
  const sitesOf = (path: string): ScriptCallerSites => ({
    runs: () => {
      const known = runs.get(path) ?? runSitesOf(path, index, siteFiles);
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
