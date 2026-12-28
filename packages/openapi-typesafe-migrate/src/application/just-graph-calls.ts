import type { BodyKey, GraphCall } from "../domain/call-graph/graph-calls.js";
import {
  anyRecipeCall,
  callsInto,
  defaultCall,
  dependencyCalls,
  type JustCall,
  namedRecipe,
  type RecipeRun,
  recipeRuns,
  shellJustCalls,
  type TargetedCall,
  writtenJustCall,
} from "../domain/call-graph/just-calls.js";
import { readJustCommandLine } from "../domain/call-graph/just-command-line.js";
import { JustFile, type JustRecipe } from "../domain/call-graph/just-file.js";
import { anyRecipeBody, recipeTextPath, textFile } from "../domain/call-graph/shell-bodies.js";
import type { ShellCalls } from "../domain/call-graph/shell-calls.js";
import { type ShellsOf, siteCalls } from "../domain/call-graph/site-calls.js";
import type { LineTarget } from "../domain/call-graph/text-line-calls.js";
import { pushTo } from "../domain/list-append.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import { readingFile } from "./tool-bugs.js";

/**
 * The justfiles of the project in its call graph (domain/call-graph/just-calls.ts): each recipe is
 * a body, and the commands of the project that run just, the recipes that run it again and the
 * recipes that depend on another are the calls into them. A call is not tied to one justfile (just
 * looks for it up from the folder it runs in), so it counts for every one that has its recipe.
 */

/** A justfile with the shell runs of its recipes, read when first asked. */
interface ReadFile {
  readonly file: JustFile;
  readonly runs: readonly RecipeRun[];
  /** The runs by the path they are read at (`recipeTextPath`). */
  readonly runAt: ReadonlyMap<string, RecipeRun>;
  /** The runs that name a file, by its last segment. */
  readonly segments: ReadonlyMap<string, readonly ShellCalls[]>;
}

/** The recipes of the project's justfiles in the call graph (above). */
export class JustGraphCalls {
  private readonly texts: ReadonlyMap<string, string>;
  private readonly commands: ProjectCommandIndex | undefined;
  private readonly shellsOf: ShellsOf;
  private readonly known = new Map<string, ReadFile>();
  private calls: ReadonlyMap<BodyKey, readonly GraphCall[]> | undefined;

  /** The texts of the justfiles by path; `shellsOf` gives the shell calls of other files. */
  constructor(
    texts: ReadonlyMap<string, string>,
    commands: ProjectCommandIndex | undefined,
    shellsOf: ShellsOf,
  ) {
    this.texts = texts;
    this.commands = commands;
    this.shellsOf = shellsOf;
  }

  private readFile(path: string): ReadFile | undefined {
    const text = this.texts.get(path);
    const known = this.known.get(path);
    if (text === undefined || known !== undefined) {
      return known;
    }
    const read = readingFile(path, () => {
      const file = new JustFile(path, text);
      const runs = recipeRuns(file);
      const segments = new Map<string, ShellCalls[]>();
      for (const { calls } of runs) {
        for (const segment of calls.segments) {
          pushTo(segments, segment, calls);
        }
      }
      const runAt = new Map(runs.map((run) => [run.calls.path, run] as const));
      return { file, runs, runAt, segments };
    });
    this.known.set(path, read);
    return read;
  }

  private get files(): readonly ReadFile[] {
    return [...this.texts.keys()].flatMap((path) => this.readFile(path) ?? []);
  }

  has(path: string): boolean {
    return this.texts.has(path);
  }

  /** The shell calls of a justfile's recipes. */
  shellsIn(path: string): readonly ShellCalls[] {
    return this.readFile(path)?.runs.map(({ calls }) => calls) ?? [];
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
      ? (this.readFile(path)?.segments.get(target.segment) ?? []).flatMap((calls) =>
          calls.callsOfSegment(target.segment),
        )
      : this.shellsIn(path).flatMap((calls) => calls.callsOf(target.name));
  }

  /** The calls into a recipe's body, or into the hub of the recipes no call names. */
  callsOf(body: BodyKey): readonly GraphCall[] {
    this.calls ??= this.allCalls();
    return this.calls.get(body) ?? [];
  }

  /** Every just call of the project by the body it runs, read once. */
  private allCalls(): Map<BodyKey, GraphCall[]> {
    const calls = new Map<BodyKey, GraphCall[]>();
    const add = ({ body, call }: TargetedCall) => pushTo(calls, body, call);
    const { files } = this;
    const byName = recipesByName(files);
    for (const call of this.justCalls()) {
      for (const file of calledFiles(call, files, byName)) {
        callsInto(file, call).forEach(add);
      }
    }
    for (const { file } of files) {
      for (const recipe of file.recipes) {
        dependencyCalls(file, recipe, (name) => {
          const own = file.recipesNamed(name);
          return own.length > 0 ? own : (byName.get(name) ?? []).flatMap(namedRecipes(name));
        }).forEach(add);
        for (const call of ownCalls(file, recipe, calls.has(anyRecipeBody(file.path)))) {
          add({ body: recipe.body, call });
        }
      }
    }
    return calls;
  }

  /** The command lines of just: of the project's commands, and of the recipes themselves. */
  private justCalls(): JustCall[] {
    const sites = (this.commands?.commands ?? [])
      .filter(({ path, values }) => !this.has(path) && readJustCommandLine(values) !== undefined)
      .map((command) => ({ command }));
    const reading = {
      shellsOf: this.shellsOf,
      read: shellJustCalls,
      written: ({ command }: (typeof sites)[number]) => writtenJustCall(command),
    };
    const own = this.files.flatMap(({ runs }) =>
      runs.flatMap(({ calls }) => shellJustCalls(calls).map(({ call }) => call)),
    );
    return [...siteCalls(sites, reading), ...own];
  }
}

const namedRecipes =
  (name: string) =>
  (file: JustFile): readonly JustRecipe[] =>
    file.recipesNamed(name);

/** The justfiles that define each recipe name or alias. */
function recipesByName(files: readonly ReadFile[]): Map<string, JustFile[]> {
  const found = new Map<string, JustFile[]>();
  for (const { file } of files) {
    for (const name of file.recipeNames) {
      pushTo(found, name, file);
    }
  }
  return found;
}

/** The justfiles a call may run: those with its first recipe, or all where it names none. */
function calledFiles(
  { call }: JustCall,
  files: readonly ReadFile[],
  byName: ReadonlyMap<string, readonly JustFile[]>,
): readonly JustFile[] {
  const [first] = call.pieces;
  const name = first?.kind === "written" ? namedRecipe(first.value) : undefined;
  return name === undefined ? files.map(({ file }) => file) : (byName.get(name) ?? []);
}

/** The calls every recipe has: its defaults, and the hub of calls that name no recipe. */
const ownCalls = (file: JustFile, recipe: JustRecipe, hasHub: boolean): GraphCall[] => [
  ...defaultCall(file, recipe),
  ...(hasHub ? [anyRecipeCall(file, recipe)] : []),
];
