import type { JustFile, JustRecipe } from "./just-file.js";

/**
 * A justfile as a call of just runs it (just-calls.ts): the recipes and aliases that its file and
 * the files it imports define, and the modules they name.
 */

const MODULE_SEPARATOR = "::";

/** Finds the justfile of a module that the files of a scope name. */
export type FindModule = (scope: ReadonlySet<string>, name: string) => JustEntry | undefined;

/** The recipes one run of just may name (above). */
export class JustEntry {
  readonly file: JustFile;
  /** The files whose names it sees (just-modules.ts). */
  readonly scope: ReadonlySet<string>;
  private readonly findModule: FindModule;

  constructor(file: JustFile, scope: ReadonlySet<string>, findModule: FindModule) {
    this.file = file;
    this.scope = scope;
    this.findModule = findModule;
  }

  /** The module that a name of this justfile runs, if it names one. */
  moduleNamed(name: string): JustEntry | undefined {
    return this.findModule(this.scope, name);
  }

  /** The recipes that a name, an alias or a path of modules runs (`gen`, `ci::gen`). */
  recipesNamed(path: string): readonly JustRecipe[] {
    return this.found(path, (entry, name) => [
      ...entry.file.recipesIn(entry.scope, name),
      // An alias names a recipe, never another alias.
      ...entry.file
        .aliasTargets(entry.scope, name)
        .flatMap((target) => entry.found(target, (at, one) => at.file.recipesIn(at.scope, one))),
    ]);
  }

  private found(
    path: string,
    read: (entry: JustEntry, name: string) => readonly JustRecipe[],
  ): readonly JustRecipe[] {
    const names = path.split(MODULE_SEPARATOR);
    const last = names.pop() ?? "";
    let entry: JustEntry | undefined = this;
    for (const name of names) {
      entry = entry?.moduleNamed(name);
    }
    return entry === undefined ? [] : read(entry, last);
  }

  /** The recipes that a call with no recipe may run. */
  get defaultRecipes(): readonly JustRecipe[] {
    return this.file.defaultRecipes(this.scope);
  }
}
