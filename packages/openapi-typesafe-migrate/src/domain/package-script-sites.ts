import { appendedRules } from "./appended-words.js";
import { CONTAINER_PROGRAMS, startsOf } from "./command-folders.js";
import { managerFolder } from "./github-env-scripts.js";
import { pushTo } from "./list-append.js";
import { type CallableScripts, scriptCalls } from "./package-script-calls.js";
import { type ProjectCommand, programName } from "./project-commands.js";
import type { RunnerRules } from "./runner-rules.js";
import { isExpandedName, NamePatterns, namePattern, patternText } from "./script-names.js";
import { type ManifestNames, WorkspacePackages } from "./workspace-packages.js";

/**
 * The commands of the project that run a package.json script (ADR-048, eighteenth review): the
 * package manager appends the words a call passes to the script's command (npm only those after
 * `--`, pnpm, yarn and bun all after the name; package-script-calls.ts), so a script that runs
 * the generator, or a script that passes its words on to it, gets them as the generator's words.
 * A call runs the script of the nearest manifest at or above its folder (its file's, or the one
 * `-C`, `--prefix` or `--dir` names), or of any package that has it for a call across the
 * workspace (`--filter`, `-r`), from a folder the tool does not know (after a `cd`), or from one
 * whose manifest has no such script. A script
 * whose last command runs another passes the words of its own callers on to that one, which the
 * call graph follows (call-graph/manifest-calls.ts).
 */

/** A command that runs a script of a manifest, and the words it passes. */
export interface ScriptCallSite {
  readonly manifest: string;
  readonly name: string;
  readonly command: ProjectCommand;
  readonly passed: readonly string[];
  /**
   * The rules by which the call passes on the words appended to its script's text, where they
   * reach it: its script's callers are then its own (package-script-calls.ts).
   */
  readonly appendedBy: RunnerRules | undefined;
  /**
   * Whether the command is proven to run this script alone: one name, in the folder of its
   * manifest, with no option or setting the tool does not know (manager-invocations.ts).
   */
  readonly isSure: boolean;
}

const KEY_SEPARATOR = "\u0000";
/** The manifest of a call of any script that may run in any folder of the project. */
export const ANY_MANIFEST = "";
/** The place of a manager call that runs in the folder it starts in. */
const HERE = "here";

/** The names of scripts, and each expanded name: a call of it may run any of them. */
const withExpanded = (names: ReadonlySet<string>) => ({
  has: (name: string) => names.has(name) || isExpandedName(name),
});

/** The manifests a command may start in; none where one of its folders is not known. */
function startManifests(
  command: ProjectCommand,
  values: readonly string[],
  packages: WorkspacePackages,
): readonly string[] {
  const isContained =
    command.innerAt !== undefined && CONTAINER_PROGRAMS.has(programName(command.values));
  const found = startsOf(command).map((one) => {
    const start = one === undefined || isContained ? undefined : managerFolder(values, one);
    return start === undefined ? undefined : packages.nearest(start);
  });
  return found.includes(undefined) ? [] : [...new Set(found as string[])];
}

/**
 * The scripts that a call may name. A folder without the script was guessed
 * wrong (a `cd` in another line or key), so its call may be one of any package that has it.
 */
function callableFrom(
  values: readonly string[],
  own: ReadonlySet<string> | undefined,
  packages: WorkspacePackages,
): CallableScripts {
  const workspace = withExpanded(packages.scripts);
  const inFolder = { own: own === undefined ? workspace : withExpanded(own), workspace };
  return scriptCalls(values, inFolder).length > 0 ? inFolder : { own: workspace, workspace };
}

/** The scripts one command runs, with the words it passes. */
function callSitesOf(command: ProjectCommand, packages: WorkspacePackages): ScriptCallSite[] {
  const values = command.values.slice(command.innerAt ?? 0);
  const owns = startManifests(command, values, packages);
  // A text that does not say its folder may start in any other one too.
  const [own] = command.packageFolder === undefined ? owns : [];
  const inFolder = own === undefined ? undefined : packages.scriptsOf(own);
  const scripts = callableFrom(values, inFolder, packages);
  const calls = scriptCalls(values, scripts);
  const { folder } = command;
  const from = folder === undefined ? undefined : managerFolder(values, folder);
  const isPassing = command.isLast && command.takesAppended === true;
  const passing = isPassing ? appendedRules(values, scripts) : undefined;
  return calls.flatMap(({ name, passed, isWorkspace, workspaces, place }) => {
    const appendedBy = passing?.get(name);
    if (isExpandedName(name)) {
      const [first = ANY_MANIFEST, ...others] = isWorkspace ? [] : owns;
      const manifest = others.length === 0 ? first : ANY_MANIFEST;
      const pattern = patternText(namePattern(name));
      return [{ manifest, name: pattern, command, passed, appendedBy, isSure: false }];
    }
    const having = owns.filter(
      (path) => !isWorkspace && packages.scriptsOf(path)?.has(name) === true,
    );
    const targets = having.length > 0 ? having : packages.withScript(name, workspaces, from);
    const isHere = (place?.kind ?? HERE) === HERE;
    const isOwn = command.innerAt === undefined;
    const isSure = isOwn && isHere && having.length === 1 && calls.length === 1;
    return targets.map((manifest) => ({ manifest, name, command, passed, appendedBy, isSure }));
  });
}

const keyOf = (manifest: string, name: string): string => `${manifest}${KEY_SEPARATOR}${name}`;

/** A pattern of script names that a call runs in a manifest (`types:*`; script-names.ts). */
export interface ManifestPattern {
  readonly manifest: string;
  readonly pattern: string;
}

/** The patterns of the calls that name no script, by their manifest. */
function patternsByManifest(sites: readonly ScriptCallSite[]): Map<string, NamePatterns> {
  const found = new Map<string, NamePatterns>();
  for (const { manifest, name } of sites.filter((site) => isExpandedName(site.name))) {
    const patterns = found.get(manifest) ?? new NamePatterns();
    patterns.add(namePattern(name));
    found.set(manifest, patterns);
  }
  return found;
}

/** The calls, each pattern that no script of its folder has as one of any (`callableFrom`). */
function withOpenPatterns(
  sites: readonly ScriptCallSite[],
  manifests: ReadonlyMap<string, ManifestNames>,
): ScriptCallSite[] {
  const known = new Set(
    [...patternsByManifest(sites)].flatMap(([path, patterns]) =>
      [...(manifests.get(path)?.scripts ?? [])].flatMap((script) =>
        patterns.matching(script).map((pattern) => keyOf(path, pattern)),
      ),
    ),
  );
  return sites.map((site) =>
    !isExpandedName(site.name) || known.has(keyOf(site.manifest, site.name))
      ? site
      : { ...site, manifest: ANY_MANIFEST },
  );
}

/** The calls of the project's package.json scripts, by the script they run. */
export class ScriptCallIndex {
  /** The calls that name their script. */
  readonly sites: readonly ScriptCallSite[];
  /** The calls whose script name is an expansion or a pattern. */
  readonly patternSites: readonly ScriptCallSite[];
  readonly #byScript = new Map<string, ScriptCallSite[]>();
  readonly #patterns: ReadonlyMap<string, NamePatterns>;

  constructor(commands: readonly ProjectCommand[], manifests: ReadonlyMap<string, ManifestNames>) {
    const packages = new WorkspacePackages(manifests);
    const sites = commands.flatMap((command) => callSitesOf(command, packages));
    const found = withOpenPatterns(sites, manifests);
    this.sites = found.filter(({ name }) => !isExpandedName(name));
    this.patternSites = found.filter(({ name }) => isExpandedName(name));
    for (const site of found) {
      pushTo(this.#byScript, keyOf(site.manifest, site.name), site);
    }
    this.#patterns = patternsByManifest(this.patternSites);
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
