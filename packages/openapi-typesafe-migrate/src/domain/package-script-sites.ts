import { folderFrom, managerFolder } from "./github-env-scripts.js";
import { appendAll } from "./list-append.js";
import { type CallableScripts, scriptCalls } from "./package-script-calls.js";
import { APPENDED_PROBE, type ProjectCommand } from "./project-commands.js";
import { passedFlags } from "./shell-policy/caller-arguments.js";
import type { CallerSite } from "./shell-policy/script-run-flags.js";

/**
 * The commands of the project that run a package.json script (ADR-048, eighteenth review): the
 * package manager appends the words a call passes to the script's command (npm only those after
 * `--`, pnpm, yarn and bun all after the name; package-script-calls.ts), so a script that runs
 * the generator, or a script that passes its words on to it, gets them as the generator's words.
 * A call runs the script of the nearest manifest at or above its folder (its file's, or the one
 * `-C`, `--prefix` or `--dir` names), or of any package that has it for a call across the
 * workspace (`--filter`, `-r`) or from a folder the tool does not know (after a `cd`). A script
 * whose last command runs another passes the words of its own callers on to that one, so the
 * callers of a script are read through such scripts, each once.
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
}

/** A place that runs a script, in its file. */
export interface ScriptCaller {
  readonly path: string;
  readonly site: CallerSite;
}

const MANIFEST_FILE = "package.json";
const PATH_SEPARATOR = "/";
const KEY_SEPARATOR = "\u0000";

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
 * `--`, and pnpm, yarn and bun all after the name (ADR-048, twentieth review).
 */
function passingNames(values: readonly string[], scripts: CallableScripts): ReadonlySet<string> {
  const calls = scriptCalls([...values, APPENDED_PROBE], scripts);
  return new Set(
    calls.filter(({ passed }) => passed.at(-1) === APPENDED_PROBE).map(({ name }) => name),
  );
}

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
    own: own === undefined ? workspace : (manifests.get(own) ?? workspace),
    workspace,
  };
  const isPassing = command.isLast && command.takesAppended === true;
  const passing = isPassing ? passingNames(command.values, scripts) : NONE;
  return scriptCalls(command.values, scripts).flatMap(({ name, passed, isWorkspace, folders }) => {
    const named =
      folder === undefined ? undefined : namedWorkspaces(name, folders, folder, manifests);
    const targets =
      isWorkspace || own === undefined ? (named ?? manifestsWith(name, manifests)) : [own];
    const passesOn = passing.has(name);
    return targets.map((manifest) => ({ manifest, name, command, passed, passesOn }));
  });
}

const keyOf = (manifest: string, name: string): string => `${manifest}${KEY_SEPARATOR}${name}`;

/** The calls of the project's package.json scripts, by the script they run. */
export class ScriptCallIndex {
  readonly sites: readonly ScriptCallSite[];
  readonly #byScript = new Map<string, ScriptCallSite[]>();

  constructor(commands: readonly ProjectCommand[], manifests: ManifestScriptNames) {
    const workspace = new Set([...manifests.values()].flatMap((names) => [...names]));
    this.sites = commands.flatMap((command) => callSitesOf(command, manifests, workspace));
    for (const site of this.sites) {
      const key = keyOf(site.manifest, site.name);
      const known = this.#byScript.get(key);
      if (known === undefined) {
        this.#byScript.set(key, [site]);
      } else {
        known.push(site);
      }
    }
  }

  /** The calls that run a script directly. */
  sitesOf(manifest: string, name: string): readonly ScriptCallSite[] {
    return this.#byScript.get(keyOf(manifest, name)) ?? [];
  }

  /** The calls that run a script, also through the scripts whose last command runs it. */
  callers(manifest: string, name: string): ScriptCallSite[] {
    const found: ScriptCallSite[] = [];
    const visited = new Set([keyOf(manifest, name)]);
    const stack = [keyOf(manifest, name)];
    for (let key = stack.pop(); key !== undefined; key = stack.pop()) {
      for (const site of this.#byScript.get(key) ?? []) {
        found.push(site);
        const { script, path } = site.command;
        const next = script === undefined || !site.passesOn ? undefined : keyOf(path, script);
        if (next !== undefined && !visited.has(next)) {
          visited.add(next);
          stack.push(next);
        }
      }
    }
    return found;
  }
}

/** A call as a caller site: its file and line, and the old flags of the words it passes. */
export function scriptCaller({ command, passed }: ScriptCallSite): ScriptCaller {
  const location = `${command.path}:${command.line}`;
  const site = { location, passed: passedFlags(passed), isForwarding: false };
  return { path: command.path, site };
}
