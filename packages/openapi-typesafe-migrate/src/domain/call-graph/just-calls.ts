import type { JustValue } from "../just-concatenations.js";
import { lastStartAt } from "../just-joined-values.js";
import { recipeScripts } from "../just-recipe-scripts.js";
import { passedWords } from "../just-value-words.js";
import type { ProjectCommand } from "../project-commands.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import { type ShellRun, shellRuns } from "../shell-policy/shell-runs.js";
import { sourceOffset } from "../source/source-map.js";
import { ALL_WORDS, type ArgPiece, type ForwardPiece } from "./caller-slots.js";
import type { BodyKey, GraphCall } from "./graph-calls.js";
import { readJustCommandLine, settingPiece } from "./just-command-line.js";
import type { JustFile, JustRecipe } from "./just-file.js";
import {
  type JustCall,
  lastName,
  NO_NAME,
  parametersOf,
  recipeCall,
  type TargetedCall,
} from "./just-line-calls.js";
import { JustNames } from "./just-names.js";
import { anyRecipeBody, namedRecipeBody, recipeTextPath } from "./shell-bodies.js";
import { ShellCalls } from "./shell-calls.js";
import { commandCall, type ShellSite, writtenPieces } from "./site-calls.js";

/**
 * The just front-end of the call graph (docs/architecture/migrate-call-graph.md, "Stage 2 as
 * designed"): a recipe is a body whose shell runs the shell front-end reads, with the names just
 * fills in them (just-names.ts). A command line of just gives the recipes it names their words by
 * position, and the variables it sets their values by name; a recipe that depends on another
 * gives it the values of its arguments, and the variables set for its own run.
 */

/** A shell run of a recipe: the file it is in, its text and its calls. */
export interface RecipeRun {
  readonly path: string;
  readonly text: string;
  readonly calls: ShellCalls;
}

/** The shell calls of one run of a recipe, or of a line no recipe holds. */
function runCalls(file: JustFile, run: ShellRun, read: { at: number; names: JustNames }) {
  const { names } = read;
  const { path, at } = file.source.placeOf(read.at);
  return new ShellCalls(findInvocations(run.text, run.holes), {
    path: recipeTextPath(path, at),
    locate: (offset) => file.locate(sourceOffset(run.map, offset)),
    isEditable: true,
    isWholeFile: true,
    body: names.body,
    outer: names.outerNames(run.text),
    ownWords: names.ownWords,
  });
}

/** The shell runs of a module's recipes, as the policy reads them (justfile-migration.ts). */
export function recipeRuns(file: JustFile): RecipeRun[] {
  const starts = file.headers.map(({ start }) => start);
  const names = new Map<number, JustNames>();
  const { scripts } = recipeScripts(file.text, file);
  return scripts
    .flatMap((script) => shellRuns(file.text, script))
    .filter(({ text }) => text.trim() !== "")
    .map((run) => {
      const at = sourceOffset(run.map, 0);
      const index = lastStartAt(starts, at);
      const own = names.get(index) ?? new JustNames(file, file.recipes[index]);
      names.set(index, own);
      return {
        path: file.source.partAt(at).path,
        text: run.text,
        calls: runCalls(file, run, { at, names: own }),
      };
    });
}

/** The just call of a command, `callOf` giving its words at some indexes as pieces. */
function justCall(
  values: readonly string[],
  callOf: (at: number, indexes: readonly number[]) => GraphCall,
): JustCall | undefined {
  const line = readJustCommandLine(values);
  if (line === undefined) {
    return undefined;
  }
  const { programAt, settings, recipeAt, file, directory } = line;
  const rest = values.slice(recipeAt).map((_, offset) => recipeAt + offset);
  return {
    ...{ file, directory },
    call: callOf(programAt, rest),
    settings: settings.flatMap(({ name, at, valueStart }) =>
      callOf(programAt, [at])
        .pieces.slice(0, 1)
        .map((piece) => ({ name, piece: settingPiece(piece, valueStart) })),
    ),
  };
}

/** The just calls of a shell text. */
export const shellJustCalls = (shell: ShellCalls): ShellSite<JustCall>[] =>
  shell.commands.flatMap((invocation) => {
    const values = invocation.words.map(({ value }) => value);
    const call = justCall(values, (at, indexes) => shell.callOfWords({ invocation, at, indexes }));
    return call === undefined ? [] : [{ invocation, call }];
  });

/** The just call of a command whose text the shell front-end does not read. */
export function writtenJustCall(command: ProjectCommand): JustCall {
  const base = commandCall(command);
  const { values } = command;
  const read = justCall(values, (_, indexes) => ({
    ...base,
    pieces: writtenPieces(indexes.map((index) => values[index] as string)),
  }));
  return read ?? { call: base, settings: [] };
}

/** The piece of an argument of a dependency: one word, whatever it holds. */
function argumentPiece(file: JustFile, value: JustValue, names: JustNames): ArgPiece {
  const written = file.text.slice(value.start, value.end);
  const { slots, isExact } = names.expressionSlots(written);
  const words = passedWords(names.expressionWords(written));
  const [slot] = slots;
  if (slot === undefined) {
    return { kind: "written", value: words.join(" "), isOneField: true };
  }
  const own = names.placedWords(written, words);
  const forward: ForwardPiece = { kind: "forward", slot, isSplit: false, isOneField: true, own };
  return isExact ? forward : { ...forward, slot: ALL_WORDS, isOpen: true, among: slots };
}

/** The calls of a recipe's dependencies, `recipesOf` finding the recipes a name runs. */
export function dependencyCalls(
  file: JustFile,
  recipe: JustRecipe,
  recipesOf: (name: string) => readonly JustRecipe[],
): TargetedCall[] {
  const names = new JustNames(file, recipe);
  return recipe.dependencies.flatMap((dependency): TargetedCall[] => {
    const call = {
      ...{ from: recipe.body, ...file.source.placeOf(dependency.start) },
      location: file.locate(dependency.start),
      pieces: dependency.arguments.map((value) => argumentPiece(file, value, names)),
      ...{ isSure: false, isEditable: false },
    };
    const recipes = recipesOf(dependency.name);
    return recipes.length === 0
      ? [{ body: namedRecipeBody(lastName(dependency.name)), call }]
      : recipes.map((one) => recipeCall(one, call, { passes: "variables" }));
  });
}

/**
 * The words a recipe's shells read by position where a call gives none: the defaults of its
 * parameters. A default that is read by name is the value rules' own (just-file-variables.ts).
 */
export function defaultCall(file: JustFile, recipe: JustRecipe): GraphCall[] {
  const { header, isPositional, parameters } = recipe;
  if (!isPositional || header.defaults.length === 0) {
    return [];
  }
  const names = new JustNames(file, recipe);
  const { start } = header;
  return [
    {
      ...{ from: undefined, ...file.source.placeOf(start), location: file.locate(start) },
      pieces: [...parameters.keys()].map((name) => ({
        ...{ kind: "written", value: names.defaultText(name), isOneField: true },
        location: names.definedAt(name),
      })),
      ...{ isSure: false, isEditable: false },
    },
  ];
}

/** The call by which a hub runs a recipe, with the words and the settings the hub gets. */
const hubRun = (from: BodyKey, recipe: JustRecipe): GraphCall => ({
  ...{ from, path: recipe.path, at: 0, location: recipe.path },
  pieces: [{ kind: "forward", slot: ALL_WORDS, isSplit: false, isOneField: false }],
  names: { ...parametersOf(recipe), passes: "variables" },
  ...{ isSure: false, isEditable: false },
});

/** The hub call by which a call of a recipe the tool does not name may run this one. */
export const anyRecipeCall = (file: JustFile, recipe: JustRecipe): GraphCall =>
  hubRun(anyRecipeBody(file.path), recipe);

/** The hub call by which a call of a name in a justfile the tool does not know runs this one. */
export const namedRecipeCall = (name: string, recipe: JustRecipe): GraphCall =>
  hubRun(namedRecipeBody(name), recipe);

/** The hub call by which a call of no known name in no known justfile may run this module's. */
export const anyFileCall = (file: JustFile): TargetedCall => ({
  body: anyRecipeBody(file.path),
  call: {
    ...{ from: anyRecipeBody(NO_NAME), path: file.path, at: 0, location: file.path },
    pieces: [{ kind: "forward", slot: ALL_WORDS, isSplit: false, isOneField: false }],
    names: { passes: "variables" },
    ...{ isSure: false, isEditable: false },
  },
});
