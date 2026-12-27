import { type OpenEdge, opened } from "../domain/closed-set.js";
import { manifestBinPaths } from "../domain/manifest-bins.js";
import { namesOriginalPackage } from "../domain/package-names.js";
import { scriptCaller } from "../domain/package-script-sites.js";
import { type CallerSite, callerSitesIn } from "../domain/shell-policy/script-run-flags.js";
import type { ScriptCallerSites } from "../domain/shell-policy/shell-effects.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import { isShellScriptPath, MANIFEST_FILE } from "./project-file-names.js";
import { lastSegment, type SegmentIndex, segmentIndex } from "./segment-index.js";
import { readingFile } from "./tool-bugs.js";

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

/** The sites in the text of `file` that run `segment`; an error names the file. */
const sitesIn = (text: string, file: string, segment: string): CallerSite[] =>
  readingFile(file, () => callerSitesIn(text, file, segment, { hasWordLists: !isManifest(file) }));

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
    .filter(([, text]) => sitesIn(text, file, segment).length > 0)
    .flatMap(([name]) => index.calls.callers(file, name))
    .map((call) => scriptCaller(call).site);
}

/**
 * Whether a file is a manifest, whose scripts a runner may give more words (`npm run a -- -it`,
 * `pnpm a -it`): the words of a script that runs the generator's script are not all it passes.
 */
const isManifest = (path: string): boolean => lastSegment(path) === MANIFEST_FILE;

/**
 * Why the sites of a manifest that names `script` may pass more than their words: the script is
 * a program of the package (`bin`), which its users run, or the manifest is no JSON the tool
 * reads; undefined where its scripts are all its runs.
 */
function manifestEdge(file: string, text: string, script: string): OpenEdge | undefined {
  const bins = manifestBinPaths(file, text);
  if (bins === undefined) {
    return "unread-site";
  }
  return bins.includes(script) ? "no-visible-caller" : undefined;
}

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
      // A manifest's script also gets the words of the runs of it that the project shows
      // (manifestScriptSites); with none, its callers are closed and pass no more (ADR-048).
      const text = texts.get(file) ?? "";
      const found = sitesIn(text, file, segment).map((site) => {
        const edge = isManifest(file) ? manifestEdge(file, text, script) : undefined;
        return edge === undefined ? site : { ...site, passed: opened(site.passed, edge) };
      });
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

/** The files the function sites are read from. */
interface FunctionSiteFiles {
  readonly index: SegmentIndex;
  readonly texts: ReadonlyMap<string, string>;
}

/**
 * The places that call the function `name` of the file at `path`: in the files that name the
 * file (they source it). A call in the body of another function that passes on all its words
 * (`f1() { f2 "$@"; }`) is read through that function's callers in turn, in its own file and
 * the files that source it, each function once (round 24): the step then names the line that
 * writes the flag (`f0 -it`), not a body whose callers the tool would call unseen. A forwarding
 * call whose function has no seen caller stays a site that passes words the tool does not see.
 */
function functionSitesOf(path: string, name: string, files: FunctionSiteFiles): CallerSite[] {
  const nodes = functionCallNodes(path, name, files);
  const yields = yieldingNodes(nodes);
  return [...nodes.values()].flatMap(({ direct, forwards }) => [
    ...direct,
    ...forwards.filter(({ to }) => !yields.has(to)).map(({ site }) => site),
  ]);
}

/** A call of a function by a forwarding body, and the key of that body's function. */
interface Forward {
  readonly site: CallerSite;
  readonly to: string;
}

/** The calls of one function of one file: the sites that write words, and the forwards. */
interface CallNode {
  readonly direct: CallerSite[];
  readonly forwards: Forward[];
}

const nodeKey = (file: string, name: string): string => `${file}\u0000${name}`;

/** The calls of each function reached from `name` of `path` through forwarding bodies. */
function functionCallNodes(path: string, name: string, files: FunctionSiteFiles) {
  const nodes = new Map<string, CallNode>();
  const pending: [string, string, boolean][] = [[path, name, false]];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [file, called, isOwnFile] = next;
    const key = nodeKey(file, called);
    if (nodes.has(key)) {
      continue;
    }
    const node: CallNode = { direct: [], forwards: [] };
    nodes.set(key, node);
    const namingFiles = files.index.namingFiles(lastSegment(file)).filter((one) => one !== file);
    const sites = (isOwnFile ? [file, ...namingFiles] : namingFiles).flatMap((caller) =>
      sitesIn(files.texts.get(caller) ?? "", caller, called).map((site) => ({
        caller,
        site,
      })),
    );
    for (const { caller, site } of sites) {
      const { forwardedBy } = site;
      if (forwardedBy === undefined || forwardedBy === called) {
        node.direct.push(site);
      } else {
        node.forwards.push({ site, to: nodeKey(caller, forwardedBy) });
        pending.push([caller, forwardedBy, true]);
      }
    }
  }
  return nodes;
}

/** The keys of the nodes from which a node with a written site is reached. */
function yieldingNodes(nodes: ReadonlyMap<string, CallNode>): Set<string> {
  const reachedFrom = new Map<string, string[]>();
  for (const [key, { forwards }] of nodes) {
    for (const { to } of forwards) {
      const known = reachedFrom.get(to) ?? [];
      reachedFrom.set(to, known);
      known.push(key);
    }
  }
  const yields = new Set([...nodes].filter(([, node]) => node.direct.length > 0).map(([k]) => k));
  const pending = [...yields];
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    for (const from of (reachedFrom.get(key) ?? []).filter((one) => !yields.has(one))) {
      yields.add(from);
      pending.push(from);
    }
  }
  return yields;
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
    ofFunction: (name) => functionSitesOf(path, name, { index, texts: files.texts }),
  });
  return (path) => (isReader(path) ? sitesOf(path) : NO_SITES);
}
