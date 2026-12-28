import { folderFrom, managerFolder } from "./github-env-scripts.js";
import { appendAll, pushTo } from "./list-append.js";
import { type CallableScripts, type ScriptCall, scriptCalls } from "./package-script-calls.js";
import { APPENDED_PROBE, type ProjectCommand } from "./project-commands.js";
import { isExpandedName, NamePatterns, namePattern, patternText } from "./script-names.js";

/**
 * The commands of the project that run a package.json script (ADR-048, eighteenth review): the
 * package manager appends the words a call passes to the script's command (npm only those after
 * `--`, pnpm, yarn and bun all after the name; package-script-calls.ts), so a script that runs
 * the generator, or a script that passes its words on to it, gets them as the generator's words.
 * A call runs the script of the nearest manifest at or above its folder (its file's, or the one
 * `-C`, `--prefix` or `--dir` names), or of any package that has it for a call across the
 * workspace (`--filter`, `-r`) or from a folder the tool does not know (after a `cd`). A script
 * whose last command runs another passes the words of its own callers on to that one, which the
 * call graph follows (call-graph/manifest-calls.ts).
 */

/** The script names of each manifest of the project, by the manifest's path. */
export type ManifestScriptNames = ReadonlyMap<string, ReadonlySet<string>>;

/** A command that runs a script of a manifest, and the words it passes. */
export interface ScriptCallSite {
  readonly manifest: string;
  readonly name: string;
  readonly command: ProjectCommand;
  readonly passed: readonly string[];
  /** Whether the words appended to its script's text reach this call: its callers are ours. */
  readonly passesOn: boolean;
  /**
   * Whether the command is proven to run this script alone: one name, in the folder of its
   * manifest, with no option or setting the tool does not know (manager-invocations.ts).
   */
  readonly isSure: boolean;
}

const MANIFEST_FILE = "package.json";
const PATH_SEPARATOR = "/";
const KEY_SEPARATOR = "\u0000";
/** The manifest of a call of any script that may run in any folder of the project. */
export const ANY_MANIFEST = "";
/** The place of a manager call that runs in the folder it starts in. */
const HERE = "here";

/** The folder of a project path, `""` for the root. */
const folderOf = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf(PATH_SEPARATOR), 0));

/** The path of the manifest in a folder. */
const manifestIn = (folder: string): string =>
  folder === "" ? MANIFEST_FILE : `${folder}${PATH_SEPARATOR}${MANIFEST_FILE}`;

/** The nearest manifest at or above a folder, as a package manager finds it. */
function nearestManifest(folder: string, manifests: ManifestScriptNames): string | undefined {
  for (let at: string | undefined = folder; at !== undefined; ) {
    if (manifests.has(manifestIn(at))) {
      return manifestIn(at);
    }
    at = at === "" ? undefined : folderOf(at);
  }
  return undefined;
}

/** The manifests whose scripts a call of `name` may run. */
const manifestsWith = (name: string, manifests: ManifestScriptNames): string[] =>
  [...manifests].filter(([, names]) => names.has(name)).map(([path]) => path);

const NONE: ReadonlySet<string> = new Set();
const CURRENT_FOLDER_RE = /^\.\/|\/$/g;

/**
 * The folders npm may read a `-w` path from: the workspace root, which is the folder of the
 * nearest manifest at or above the call's folder or of one above it that declares workspaces
 * (ADR-048, twenty-first review). The tool reads all manifest folders at or above it, a superset.
 */
function rootCandidates(folder: string, manifests: ManifestScriptNames): string[] {
  const found: string[] = [];
  for (let at: string | undefined = folder; at !== undefined; ) {
    appendAll(found, manifests.has(manifestIn(at)) ? [at] : []);
    at = at === "" ? undefined : folderOf(at);
  }
  return found;
}

/**
 * The manifests of the workspaces an npm call names by folder (`-w p/a`) that have the script,
 * each path read from every candidate workspace root (above); undefined where a name is no
 * folder of a manifest from any of them (a package name), so any package may match.
 */
function namedWorkspaces(
  name: string,
  folders: readonly string[] | undefined,
  from: string,
  manifests: ManifestScriptNames,
): string[] | undefined {
  const roots = rootCandidates(from, manifests);
  const pathsOf = (written: string) =>
    roots
      .map((root) => folderFrom(root, written.replace(CURRENT_FOLDER_RE, "")))
      .flatMap((folder) => (folder === undefined ? [] : [manifestIn(folder)]))
      .filter((path) => manifests.has(path));
  const named = folders?.map(pathsOf);
  if (named === undefined || named.some((paths) => paths.length === 0)) {
    return undefined;
  }
  return [...new Set(named.flat())].filter((path) => manifests.get(path)?.has(name) === true);
}

/**
 * The scripts a script's last command passes the words appended to it on to: npm only after
 * `--`, and pnpm, yarn and bun all after the name (ADR-048, twentieth review); a task runner
 * where a placeholder of the task takes them (`run-s "gen -- {@} -o x.ts" --`).
 */
function passingNames(values: readonly string[], scripts: CallableScripts): ReadonlySet<string> {
  const wordsOf = ({ name, passed }: ScriptCall) => [name, ...passed].join(KEY_SEPARATOR);
  const own = new Set(scriptCalls(values, scripts).map(wordsOf));
  const probed = scriptCalls([...values, APPENDED_PROBE], scripts);
  return new Set(probed.filter((call) => !own.has(wordsOf(call))).map(({ name }) => name));
}

/** The names of scripts, and each expanded name: a call of it may run any of them. */
const withExpanded = (names: ReadonlySet<string>) => ({
  has: (name: string) => names.has(name) || isExpandedName(name),
});

/** The scripts one command runs, with the words it passes. */
function callSitesOf(
  command: ProjectCommand,
  manifests: ManifestScriptNames,
  workspace: ReadonlySet<string>,
): ScriptCallSite[] {
  const folder =
    command.folder === undefined ? undefined : managerFolder(command.values, command.folder);
  const own = folder === undefined ? undefined : nearestManifest(folder, manifests);
  const scripts: CallableScripts = {
    own: withExpanded(own === undefined ? workspace : (manifests.get(own) ?? workspace)),
    workspace: withExpanded(workspace),
  };
  const isPassing = command.isLast && command.takesAppended === true;
  const passing = isPassing ? passingNames(command.values, scripts) : NONE;
  const calls = scriptCalls(command.values, scripts);
  return calls.flatMap(({ name, passed, isWorkspace, folders, place }) => {
    const passesOn = passing.has(name);
    if (isExpandedName(name)) {
      const manifest = isWorkspace ? ANY_MANIFEST : (own ?? ANY_MANIFEST);
      const pattern = patternText(namePattern(name));
      return [{ manifest, name: pattern, command, passed, passesOn, isSure: false }];
    }
    const named =
      folder === undefined ? undefined : namedWorkspaces(name, folders, folder, manifests);
    const targets =
      isWorkspace || own === undefined ? (named ?? manifestsWith(name, manifests)) : [own];
    const isHere = (place?.kind ?? HERE) === HERE;
    const isSure = isHere && !isWorkspace && own !== undefined && calls.length === 1;
    return targets.map((manifest) => ({ manifest, name, command, passed, passesOn, isSure }));
  });
}

const keyOf = (manifest: string, name: string): string => `${manifest}${KEY_SEPARATOR}${name}`;

/** A pattern of script names that a call runs in a manifest (`types:*`; script-names.ts). */
export interface ManifestPattern {
  readonly manifest: string;
  readonly pattern: string;
}

/** The calls of the project's package.json scripts, by the script they run. */
export class ScriptCallIndex {
  /** The calls that name their script. */
  readonly sites: readonly ScriptCallSite[];
  /** The calls whose script name is an expansion or a pattern. */
  readonly patternSites: readonly ScriptCallSite[];
  readonly #byScript = new Map<string, ScriptCallSite[]>();
  readonly #patterns = new Map<string, NamePatterns>();

  constructor(commands: readonly ProjectCommand[], manifests: ManifestScriptNames) {
    const workspace = new Set([...manifests.values()].flatMap((names) => [...names]));
    const found = commands.flatMap((command) => callSitesOf(command, manifests, workspace));
    this.sites = found.filter(({ name }) => !isExpandedName(name));
    this.patternSites = found.filter(({ name }) => isExpandedName(name));
    for (const site of found) {
      pushTo(this.#byScript, keyOf(site.manifest, site.name), site);
    }
    for (const { manifest, name } of this.patternSites) {
      const patterns = this.#patterns.get(manifest) ?? new NamePatterns();
      patterns.add(namePattern(name));
      this.#patterns.set(manifest, patterns);
    }
  }

  /** The calls that run a script, or a pattern of scripts, by the name they write. */
  sitesOf(manifest: string, name: string): readonly ScriptCallSite[] {
    return this.#byScript.get(keyOf(manifest, name)) ?? [];
  }

  /** The patterns of script names that may run the script `name` of a manifest. */
  patternsOf(manifest: string, name: string): ManifestPattern[] {
    return [manifest, ANY_MANIFEST].flatMap((at) =>
      (this.#patterns.get(at)?.matching(name) ?? []).map((pattern) => ({ manifest: at, pattern })),
    );
  }
}
