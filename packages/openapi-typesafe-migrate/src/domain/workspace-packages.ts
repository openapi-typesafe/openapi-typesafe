import { folderFrom } from "./github-env-scripts.js";
import { appendAll, pushTo } from "./list-append.js";
import type { NamedWorkspaces } from "./manager-invocations.js";

/** The packages of the project, by folder and by name, as a script call finds them. */

const MANIFEST_FILE = "package.json";
const PATH_SEPARATOR = "/";
const CURRENT_FOLDER_RE = /^\.\/|\/$/g;

/** What the calls ask of one manifest. */
export interface ManifestNames {
  /** The `name` of the package, where it has one. */
  readonly packageName?: string | undefined;
  readonly scripts: ReadonlySet<string>;
}

/** The folder of a project path, `""` for the root. */
const folderOf = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf(PATH_SEPARATOR), 0));

/** The path of the manifest in a folder. */
const manifestIn = (folder: string): string =>
  folder === "" ? MANIFEST_FILE : `${folder}${PATH_SEPARATOR}${MANIFEST_FILE}`;

/** A package name without its scope (`web` of `@acme/web`). */
const withoutScope = (name: string): string => name.slice(name.lastIndexOf(PATH_SEPARATOR) + 1);

/** The manifests of the project (above), by their paths. */
export class WorkspacePackages {
  /** The names of the scripts of all manifests. */
  readonly scripts: ReadonlySet<string>;
  private readonly manifests: ReadonlyMap<string, ManifestNames>;
  private readonly byName = new Map<string, string[]>();
  private readonly byBareName = new Map<string, string[]>();
  private readonly byScript = new Map<string, string[]>();

  constructor(manifests: ReadonlyMap<string, ManifestNames>) {
    this.manifests = manifests;
    for (const [path, { packageName, scripts }] of manifests) {
      if (packageName !== undefined) {
        pushTo(this.byName, packageName, path);
        pushTo(this.byBareName, withoutScope(packageName), path);
      }
      for (const script of scripts) {
        pushTo(this.byScript, script, path);
      }
    }
    this.scripts = new Set(this.byScript.keys());
  }

  /** The names of the scripts of a manifest. */
  scriptsOf(path: string): ReadonlySet<string> | undefined {
    return this.manifests.get(path)?.scripts;
  }

  /** The nearest manifest at or above a folder, as a package manager finds it. */
  nearest(folder: string): string | undefined {
    const [root] = this.rootCandidates(folder);
    return root === undefined ? undefined : manifestIn(root);
  }

  /**
   * The manifests whose script `script` a call across the workspace may run: those of the
   * packages it names, or every one that has it where it names none the tool can tell.
   */
  withScript(script: string, named?: NamedWorkspaces, from?: string): readonly string[] {
    const selected = named === undefined ? undefined : this.selected(named, from);
    return selected === undefined
      ? (this.byScript.get(script) ?? [])
      : selected.filter((path) => this.scriptsOf(path)?.has(script) === true);
  }

  /**
   * The manifests of the packages a call names. A filter is a package name and nothing else, so
   * one that no package has selects none. npm's `-w` may also name a folder, read from every
   * candidate workspace root (below), so a word that is neither may be any package: undefined.
   */
  private selected({ names, mayBeFolder }: NamedWorkspaces, from?: string): string[] | undefined {
    const found = names.map((name) => [
      ...this.named(name),
      ...(mayBeFolder ? this.inFolder(name, from) : []),
    ]);
    const isOpen = mayBeFolder && found.some((paths) => paths.length === 0);
    return isOpen ? undefined : [...new Set(found.flat())];
  }

  /** The packages of a name; pnpm also takes the name without its scope where none has it whole. */
  private named(name: string): readonly string[] {
    return this.byName.get(name) ?? this.byBareName.get(name) ?? [];
  }

  private inFolder(written: string, from: string | undefined): string[] {
    const path = written.replace(CURRENT_FOLDER_RE, "");
    return (from === undefined ? [] : this.rootCandidates(from))
      .map((root) => folderFrom(root, path))
      .flatMap((folder) => (folder === undefined ? [] : [manifestIn(folder)]))
      .filter((manifest) => this.manifests.has(manifest));
  }

  /**
   * The folders npm may read a `-w` path from: the workspace root, which is the folder of the
   * nearest manifest at or above the call's folder or of one above it that declares workspaces
   * (ADR-048, twenty-first review). The tool reads all manifest folders at or above it, a
   * superset, the nearest one first.
   */
  private rootCandidates(folder: string): string[] {
    const found: string[] = [];
    for (let at: string | undefined = folder; at !== undefined; ) {
      appendAll(found, this.manifests.has(manifestIn(at)) ? [at] : []);
      at = at === "" ? undefined : folderOf(at);
    }
    return found;
  }
}
