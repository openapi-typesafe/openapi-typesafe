import { JustSource } from "./just-source.js";
import { pushTo } from "./list-append.js";
import { projectPathFrom, referencedProjectPath } from "./relative-references.js";

/**
 * How the justfiles of a project belong together, as the real just 1.60 reads them: an `import`
 * joins a file to the module of the file that names it (just-source.ts), and `mod name` makes
 * another justfile a module that a call names by its path (`just ci gen`, `just ci::gen`). Files
 * that imports connect, also through a file that two roots share, are one text.
 */

const IMPORT_RE = /^import\??[ \t]+(?:'([^'\n]+)'|"([^"\n]+)")/gm;
const MODULE_RE =
  /^mod\??[ \t]+([A-Za-z_][A-Za-z0-9_-]*)(?:[ \t]+(?:'([^'\n]+)'|"([^"\n]+)"))?[ \t]*(?:#.*)?$/gm;
/** The names just looks for in the folder of a module, and in the folder it runs in. */
export const JUSTFILE_NAMES: readonly string[] = ["justfile", "Justfile", ".justfile"];
const MODULE_FILE_NAMES: readonly string[] = ["mod.just", ...JUSTFILE_NAMES];
const EXTENSION = ".just";
const SEPARATOR = "/";

/** The folder of a project path, `""` for the root. */
export const justFolder = (path: string): string =>
  path.slice(0, Math.max(0, path.lastIndexOf(SEPARATOR)));

/** A name in a folder, as a project path. */
export const inFolder = (folder: string, name: string): string =>
  folder === "" ? name : `${folder}${SEPARATOR}${name}`;

/** The project paths that `mod name 'path'` of the file at `from` may read, the first that is. */
function modulePaths(from: string, name: string, written: string | undefined): string[] {
  const folder = justFolder(from);
  const base = written === undefined ? inFolder(folder, name) : projectPathFrom(folder, written);
  if (base === undefined) {
    return [];
  }
  const file = written === undefined ? `${base}${EXTENSION}` : base;
  return [file, ...MODULE_FILE_NAMES.map((one) => inFolder(base, one))];
}

/** The justfiles of a project as modules (above). */
export class JustModules {
  private readonly texts: ReadonlyMap<string, string>;
  private readonly imports = new Map<string, string[]>();
  private readonly importers = new Map<string, string[]>();
  private readonly sourceAt = new Map<string, JustSource>();
  private readonly scopes = new Map<string, ReadonlySet<string>>();
  /** The files of the modules that each file names, by the file and the name. */
  private readonly modules = new Map<string, ReadonlyMap<string, string>>();

  constructor(texts: ReadonlyMap<string, string>) {
    this.texts = texts;
    for (const [path, text] of texts) {
      this.readImports(path, text);
    }
    for (const path of texts.keys()) {
      if (!this.sourceAt.has(path)) {
        const source = this.joined(path);
        for (const part of source.parts) {
          this.sourceAt.set(part.path, source);
        }
      }
    }
  }

  private readImports(path: string, text: string): void {
    for (const [, single, double] of text.matchAll(IMPORT_RE)) {
      const target = referencedProjectPath(path, single ?? double ?? "");
      if (target !== undefined && target !== path && this.texts.has(target)) {
        pushTo(this.imports, path, target);
        pushTo(this.importers, target, path);
      }
    }
  }

  private isRoot(path: string): boolean {
    return !this.importers.has(path);
  }

  /** The paths that `next` reaches from some paths, those too, the nearest first. */
  private reached(from: Iterable<string>, next: (path: string) => readonly string[]) {
    const found = new Set(from);
    // A set grows while it is read, so this follows each path once.
    for (const path of found) {
      for (const one of next(path)) {
        found.add(one);
      }
    }
    return found;
  }

  private readonly imported = (path: string): readonly string[] => this.imports.get(path) ?? [];

  /** The text of every file that imports connect with `path`, the roots last. */
  private joined(path: string): JustSource {
    const all = this.reached([path], (one) => [
      ...this.imported(one),
      ...(this.importers.get(one) ?? []),
    ]);
    const roots = [...all].filter((one) => this.isRoot(one));
    const nearestFirst = this.reached(
      [...roots, ...(roots.length === 0 ? [path] : [])],
      this.imported,
    );
    return new JustSource(
      [...nearestFirst].reverse().map((one) => ({
        ...{ path: one, text: this.texts.get(one) ?? "" },
        isRoot: this.isRoot(one) || roots.length === 0,
      })),
    );
  }

  /** The module text a file is in, or undefined for a file that is no justfile. */
  sourceOf(path: string): JustSource | undefined {
    return this.sourceAt.get(path);
  }

  /** Every module text, once. */
  get sources(): ReadonlySet<JustSource> {
    return new Set(this.sourceAt.values());
  }

  /**
   * The files whose names a run of the justfile at `path` sees: its own and those it imports. A
   * file that others import sees every file of its module, as any of its roots may run it.
   */
  scopeOf(path: string): ReadonlySet<string> {
    const known = this.scopes.get(path);
    const scope =
      known ??
      (this.isRoot(path)
        ? this.reached([path], this.imported)
        : new Set(this.sourceOf(path)?.parts.map((part) => part.path)));
    this.scopes.set(path, scope);
    return scope;
  }

  /** The file of the module that a file of `scope` names `name`. */
  moduleIn(scope: ReadonlySet<string>, name: string): string | undefined {
    for (const path of scope) {
      const found = this.modulesOf(path).get(name);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }

  private modulesOf(path: string): ReadonlyMap<string, string> {
    const known = this.modules.get(path);
    if (known !== undefined) {
      return known;
    }
    const found = new Map<string, string>();
    for (const [, name = "", single, double] of (this.texts.get(path) ?? "").matchAll(MODULE_RE)) {
      const file = modulePaths(path, name, single ?? double).find((one) => this.texts.has(one));
      if (file !== undefined) {
        found.set(name, file);
      }
    }
    this.modules.set(path, found);
    return found;
  }

  /** Whether any file names a module `name`. */
  hasModule(name: string): boolean {
    return this.moduleNames.has(name);
  }

  private allNames: ReadonlySet<string> | undefined;

  private get moduleNames(): ReadonlySet<string> {
    this.allNames ??= new Set(
      [...this.texts.keys()].flatMap((path) => [...this.modulesOf(path).keys()]),
    );
    return this.allNames;
  }
}
