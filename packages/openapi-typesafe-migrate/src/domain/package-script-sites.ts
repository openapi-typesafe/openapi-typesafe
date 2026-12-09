import { managerFolder } from "./github-env-scripts.js";
import { type CallableScripts, launchedWords, scriptCalls } from "./package-script-calls.js";
import type { ProjectCommand } from "./project-commands.js";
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

/** The scripts one command runs, with the words it passes. */
function callSitesOf(
  command: ProjectCommand,
  manifests: ManifestScriptNames,
  workspace: ReadonlySet<string>,
): ScriptCallSite[] {
  const folder =
    command.folder === undefined
      ? undefined
      : managerFolder(launchedWords(command.values), command.folder);
  const own = folder === undefined ? undefined : nearestManifest(folder, manifests);
  const scripts: CallableScripts = {
    own: own === undefined ? workspace : (manifests.get(own) ?? workspace),
    workspace,
  };
  return scriptCalls(command.values, scripts).flatMap(({ name, passed, isWorkspace }) => {
    const targets = isWorkspace || own === undefined ? manifestsWith(name, manifests) : [own];
    return targets.map((manifest) => ({ manifest, name, command, passed }));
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

  /** The calls that run a script, also through the scripts whose last command runs it. */
  callers(manifest: string, name: string): ScriptCallSite[] {
    const found: ScriptCallSite[] = [];
    const visited = new Set([keyOf(manifest, name)]);
    const stack = [keyOf(manifest, name)];
    for (let key = stack.pop(); key !== undefined; key = stack.pop()) {
      for (const site of this.#byScript.get(key) ?? []) {
        found.push(site);
        const { script, path, isLast } = site.command;
        const next = script === undefined || !isLast ? undefined : keyOf(path, script);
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
  const { flags, isKnown } = passedFlags(passed);
  const location = `${command.path}:${command.line}`;
  return { path: command.path, site: { location, flags, isKnown, isForwarding: false } };
}
