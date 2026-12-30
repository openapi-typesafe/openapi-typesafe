import type { BodyKey, GraphCall } from "../domain/call-graph/graph-calls.js";
import {
  anyFileCall,
  anyRecipeCall,
  defaultCall,
  dependencyCalls,
  namedRecipeCall,
  type RecipeRun,
  recipeRuns,
  shellJustCalls,
  writtenJustCall,
} from "../domain/call-graph/just-calls.js";
import { readJustCommandLine } from "../domain/call-graph/just-command-line.js";
import { JustEntry } from "../domain/call-graph/just-entry.js";
import { JustFile, type JustRecipe } from "../domain/call-graph/just-file.js";
import {
  callsInto,
  hubCalls,
  NO_NAME,
  type TargetedCall,
} from "../domain/call-graph/just-line-calls.js";
import { SeenFlags } from "../domain/call-graph/seen-flags.js";
import {
  anyRecipeBody,
  namedRecipeBody,
  recipeTextPath,
  textFile,
} from "../domain/call-graph/shell-bodies.js";
import type { ShellCalls } from "../domain/call-graph/shell-calls.js";
import { type ShellsOf, SiteCalls, shellsBySegment } from "../domain/call-graph/site-calls.js";
import type { LineTarget } from "../domain/call-graph/text-line-calls.js";
import { startsOf } from "../domain/command-folders.js";
import { JustModules } from "../domain/just-modules.js";
import type { JustSource } from "../domain/just-source.js";
import { pushTo } from "../domain/list-append.js";
import { type PlacedJustCall, runFolder, targetFiles } from "./just-call-files.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import { readingFile } from "./tool-bugs.js";

/**
 * The justfiles of the project in its call graph (domain/call-graph/just-calls.ts): each recipe is
 * a body, and the commands of the project that run just, the recipes that run it again and the
 * recipes that depend on another are the calls into them. A call runs the justfile just finds for
 * it (just-call-files.ts); where the tool cannot tell which, it runs the hub of the name it calls,
 * which every justfile's recipe of that name reads.
 */

/** A just module with the shell runs of its recipes, read when first asked. */
interface ReadFile {
  readonly file: JustFile;
  readonly runs: readonly RecipeRun[];
  /** The runs by the path they are read at (`recipeTextPath`). */
  readonly runAt: ReadonlyMap<string, RecipeRun>;
  /** The runs that each file writes, and those that name a file by its last segment. */
  readonly byPath: ReadonlyMap<string, readonly ShellCalls[]>;
  readonly segments: ReadonlyMap<string, ReadonlyMap<string, readonly ShellCalls[]>>;
}

/** The runs of a module by what the graph asks for them (above). */
function readSource(source: JustSource): ReadFile {
  const file = new JustFile(source);
  const runs = recipeRuns(file);
  const byPath = new Map<string, ShellCalls[]>();
  for (const { path, calls } of runs) {
    pushTo(byPath, path, calls);
  }
  const segments = new Map([...byPath].map(([path, calls]) => [path, shellsBySegment(calls)]));
  const runAt = new Map(runs.map((run) => [run.calls.path, run] as const));
  return { file, runs, runAt, byPath, segments };
}

/** The recipes of the project's justfiles in the call graph (above). */
export class JustGraphCalls {
  private readonly texts: ReadonlyMap<string, string>;
  private readonly modules: JustModules;
  private readonly commands: ProjectCommandIndex | undefined;
  private readonly shellsOf: ShellsOf;
  private readonly known = new Map<JustSource, ReadFile>();
  private readonly entries = new Map<string, JustEntry | undefined>();
  private calls: ReadonlyMap<BodyKey, readonly GraphCall[]> | undefined;
  private seen: ReadonlyMap<string, SeenFlags> | undefined;

  /** The texts of the justfiles by path; `shellsOf` gives the shell calls of other files. */
  constructor(
    texts: ReadonlyMap<string, string>,
    commands: ProjectCommandIndex | undefined,
    shellsOf: ShellsOf,
  ) {
    this.texts = texts;
    this.modules = new JustModules(texts);
    this.commands = commands;
    this.shellsOf = shellsOf;
  }

  /** The text of the module a justfile is in. */
  sourceOf(path: string): JustSource | undefined {
    return this.modules.sourceOf(path);
  }

  private readFile(path: string): ReadFile | undefined {
    const source = this.modules.sourceOf(path);
    const known = source === undefined ? undefined : this.known.get(source);
    if (source === undefined || known !== undefined) {
      return known;
    }
    const read = readingFile(source.path, () => readSource(source));
    this.known.set(source, read);
    return read;
  }

  private get files(): readonly ReadFile[] {
    return [...this.modules.sources].flatMap(({ path }) => this.readFile(path) ?? []);
  }

  has(path: string): boolean {
    return this.texts.has(path);
  }

  /** The shell calls of a justfile's recipes. */
  shellsIn(path: string): readonly ShellCalls[] {
    return this.readFile(path)?.byPath.get(path) ?? [];
  }

  /** The shell calls of the run read at `path`, if it is a recipe's. */
  textAt(path: string): ShellCalls | undefined {
    return this.readFile(textFile(path))?.runAt.get(path)?.calls;
  }

  /** The shell calls of the run that starts at `at`, where the graph reads the same text. */
  runCalls(path: string, at: number, text: string): ShellCalls | undefined {
    const read = this.readFile(path)?.runAt.get(recipeTextPath(path, at));
    return read?.text === text ? read.calls : undefined;
  }

  /** The calls of a target in the recipes of a justfile, by the shell front-end. */
  callsIn(path: string, target: LineTarget): GraphCall[] {
    return target.kind === "segment"
      ? (this.readFile(path)?.segments.get(path)?.get(target.segment) ?? []).flatMap((calls) =>
          calls.callsOfSegment(target.segment),
        )
      : this.shellsIn(path).flatMap((calls) => calls.callsOf(target.name));
  }

  /** The calls into a recipe's body, or into a hub of the recipes. */
  callsOf(body: BodyKey): readonly GraphCall[] {
    this.calls ??= this.allCalls();
    return this.calls.get(body) ?? [];
  }

  /** The names and aliases that run each recipe. */
  recipeNames(): Map<BodyKey, string[]> {
    const names = new Map<BodyKey, string[]>();
    for (const [name, recipes] of recipeNames(this.files)) {
      for (const { body } of recipes) {
        pushTo(names, body, name);
      }
    }
    return names;
  }

  /** The calls that run a recipe by one of its names, with the old flags they pass. */
  callsNamed(name: string): SeenFlags | undefined {
    this.seen ??= this.seenCalls();
    return this.seen.get(name);
  }

  private seenCalls(): Map<string, SeenFlags> {
    const seen = new Map<string, SeenFlags>();
    for (const [body, names] of this.recipeNames()) {
      for (const name of names) {
        const calls = seen.get(name) ?? new SeenFlags();
        for (const call of this.callsOf(body)) {
          calls.addCall(call);
        }
        seen.set(name, calls);
      }
    }
    return seen;
  }

  /** The justfile at a path as a call runs it. */
  private entryAt(path: string): JustEntry | undefined {
    if (!this.entries.has(path)) {
      const file = this.readFile(path)?.file;
      const find = (scope: ReadonlySet<string>, name: string) => {
        const found = this.modules.moduleIn(scope, name);
        return found === undefined ? undefined : this.entryAt(found);
      };
      const entry = file && new JustEntry(file, this.modules.scopeOf(path), find);
      this.entries.set(path, entry);
    }
    return this.entries.get(path);
  }

  /** Every just call of the project by the body it runs, read once. */
  private allCalls(): Map<BodyKey, GraphCall[]> {
    const calls = new Map<BodyKey, GraphCall[]>();
    const add = ({ body, call }: TargetedCall) => pushTo(calls, body, call);
    const { files } = this;
    const named = recipeNames(files);
    const known = {
      isRecipe: (name: string) => named.has(name),
      isModule: (name: string) => this.modules.hasModule(name),
    };
    for (const placed of this.justCalls()) {
      const own = targetFiles(placed, this.modules).flatMap((path) => {
        const entry = this.entryAt(path);
        return entry === undefined ? [] : callsInto(entry, placed.call);
      });
      (own.length > 0 ? own : hubCalls(placed.call, known)).forEach(add);
    }
    for (const { file } of files) {
      for (const recipe of file.recipes) {
        const entry = this.entryAt(recipe.path);
        dependencyCalls(file, recipe, (name) => entry?.recipesNamed(name) ?? []).forEach(add);
      }
    }
    this.addHubRuns(calls, named);
    return calls;
  }

  /** The runs of each recipe by the hubs that have calls, and by its own defaults. */
  private addHubRuns(
    calls: Map<BodyKey, GraphCall[]>,
    named: ReadonlyMap<string, readonly JustRecipe[]>,
  ): void {
    const { files } = this;
    for (const [name, recipes] of named) {
      if (calls.has(namedRecipeBody(name))) {
        for (const recipe of recipes) {
          pushTo(calls, recipe.body, namedRecipeCall(name, recipe));
        }
      }
    }
    const isAnyFile = calls.has(anyRecipeBody(NO_NAME));
    for (const { file } of files) {
      const hub = anyFileCall(file);
      if (isAnyFile) {
        pushTo(calls, hub.body, hub.call);
      }
      const isAnyRecipe = calls.has(hub.body);
      for (const recipe of file.recipes) {
        const hubs = isAnyRecipe ? [anyRecipeCall(file, recipe)] : [];
        for (const call of [...defaultCall(file, recipe), ...hubs]) {
          pushTo(calls, recipe.body, call);
        }
      }
    }
  }

  /** The command lines of just: of the project's commands, and of the recipes themselves. */
  private justCalls(): PlacedJustCall[] {
    const sites = (this.commands?.commands ?? [])
      .filter(({ path, values }) => !this.has(path) && readJustCommandLine(values) !== undefined)
      .map((command) => ({ command }));
    const reading = {
      shellsOf: this.shellsOf,
      read: shellJustCalls,
      written: ({ command }: (typeof sites)[number]) => writtenJustCall(command),
    };
    const found = new SiteCalls(reading).callsOf(sites).flatMap((call, index) =>
      startsOf(sites[index]?.command ?? { folder: undefined }).map((folder) => ({
        call,
        folder,
        justfile: undefined,
      })),
    );
    const own = this.files.flatMap(({ file, runs }) =>
      runs.flatMap(({ path, text, calls }) => {
        const place = runFolder(file.source, path, text);
        return shellJustCalls(calls).map(({ call }) => ({ call, ...place }));
      }),
    );
    return [...found, ...own];
  }
}

/**
 * The recipes of the project by each name that runs them: their own, their aliases, and none for
 * a call with no recipe. An alias across modules is its module's recipe, called by its last name.
 */
function recipeNames(files: readonly ReadFile[]): Map<string, JustRecipe[]> {
  const found = new Map<string, JustRecipe[]>();
  const add = (name: string, recipes: readonly JustRecipe[]) => {
    for (const recipe of recipes) {
      pushTo(found, name, recipe);
    }
  };
  for (const { file } of files) {
    for (const recipe of file.recipes) {
      add(recipe.name, [recipe]);
    }
    const paths = new Set(file.source.parts.map((part) => part.path));
    for (const { path, name } of file.aliasNames) {
      for (const target of file.aliasTargets(new Set([path]), name)) {
        add(name, file.recipesIn(paths, target));
      }
    }
    add(NO_NAME, file.defaultRecipes(paths));
  }
  return found;
}
