import type { JustValue } from "../just-concatenations.js";
import { lastStartAt } from "../just-joined-values.js";
import { recipeScripts } from "../just-recipe-scripts.js";
import { passedWords } from "../just-value-words.js";
import { appendAll } from "../list-append.js";
import type { ProjectCommand } from "../project-commands.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import { expandsWord } from "../shell-policy/caller-arguments.js";
import { type ShellRun, shellRuns } from "../shell-policy/shell-runs.js";
import { sourceOffset } from "../source/source-map.js";
import { ALL_WORDS, type ArgPiece, type ForwardPiece } from "./caller-slots.js";
import type { GraphCall, NamedPieces } from "./graph-calls.js";
import { readJustCommandLine, settingPiece } from "./just-command-line.js";
import type { JustFile, JustRecipe } from "./just-file.js";
import { JustNames } from "./just-names.js";
import { anyRecipeBody, recipeTextPath } from "./shell-bodies.js";
import { ShellCalls } from "./shell-calls.js";
import { commandCall, type ShellSite, writtenPieces } from "./site-calls.js";

/**
 * The just front-end of the call graph (docs/architecture/migrate-call-graph.md, "Stage 2 as
 * designed"): a recipe is a body whose shell runs the shell front-end reads, with the names just
 * fills in them (just-names.ts). A command line of just gives the recipes it names their words by
 * position, and the variables it sets their values by name; a recipe that depends on another
 * gives it the values of its arguments, and the variables set for its own run.
 */

/** A shell run of a recipe: where it starts in the justfile, its text and its calls. */
export interface RecipeRun {
  readonly at: number;
  readonly text: string;
  readonly calls: ShellCalls;
}

/** The shell calls of one run of a recipe, or of a line no recipe holds. */
function runCalls(file: JustFile, run: ShellRun, read: { at: number; names: JustNames }) {
  const { at, names } = read;
  return new ShellCalls(findInvocations(run.text, run.holes), {
    path: recipeTextPath(file.path, at),
    locate: (offset) => file.locate(sourceOffset(run.map, offset)),
    isEditable: true,
    isWholeFile: true,
    body: names.body,
    outer: names.outerNames(run.text),
    ownWords: names.ownWords,
  });
}

/** The shell runs of a justfile's recipes, as the policy reads them (justfile-migration.ts). */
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
      return { at, text: run.text, calls: runCalls(file, run, { at, names: own }) };
    });
}

/** A command line of just: its call, the words from its first recipe on, and what it sets. */
export interface JustCall {
  readonly call: GraphCall;
  readonly settings: readonly { readonly name: string; readonly piece: ArgPiece }[];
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
  const { programAt, settings, recipeAt } = line;
  const rest = values.slice(recipeAt).map((_, offset) => recipeAt + offset);
  return {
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

const HOLE_OPEN = "{{";
const MODULE_SEPARATOR_RE = /\/|::/;
/** Whether a name is one the tool does not see. */
const isUnseen = (name: string): boolean => expandsWord(name) || name.includes(HOLE_OPEN);
/** The recipe a word names: `gen`, `ci/gen`, `ci::gen`. */
const recipeName = (word: string): string => word.split(MODULE_SEPARATOR_RE).at(-1) ?? "";

/** The recipe a word names, or undefined where the tool does not see it. */
export const namedRecipe = (word: string): string | undefined =>
  isUnseen(word) ? undefined : recipeName(word);

/** The variables of a file that a call sets, with those whose values read them. */
function setVariables(file: JustFile, settings: JustCall["settings"]) {
  const set = new Map<string, readonly ArgPiece[]>();
  for (const { name, piece } of settings) {
    const names = isUnseen(name) ? file.variables : file.settingsOf(name);
    for (const one of names) {
      set.set(one, [...(set.get(one) ?? []), piece]);
    }
  }
  return set;
}

/** A call into a body of the graph: the body, and the call with the words it gives. */
export interface TargetedCall {
  readonly body: GraphCall["from"] & string;
  readonly call: GraphCall;
}

/** How a recipe reads the words of a call. */
const parametersOf = ({ parameters, isPositional }: JustRecipe) => ({ parameters, isPositional });

/** A call of a recipe with some of the words of a command line. */
function recipeCall(recipe: JustRecipe, call: GraphCall, names: NamedPieces): TargetedCall {
  const read = { ...names, ...parametersOf(recipe) };
  return { body: recipe.body, call: { ...call, names: read, isSure: false, isEditable: false } };
}

/** The words that name recipes, and how the words of a command line are split among them. */
function splitCalls(file: JustFile, call: GraphCall, names: NamedPieces): TargetedCall[] {
  const { pieces } = call;
  const found: TargetedCall[] = [];
  for (let at = 0; at < pieces.length; ) {
    const word = pieces[at] as ArgPiece;
    const rest = pieces.slice(at + 1);
    if (word.kind === "forward" || isUnseen(word.value)) {
      return [
        ...found,
        { body: anyRecipeBody(file.path), call: { ...call, pieces: rest, names, isSure: false } },
      ];
    }
    const recipes = file.recipesNamed(recipeName(word.value));
    const count = Math.max(0, ...recipes.map(({ maxArguments }) => maxArguments));
    const given = rest.slice(0, count);
    const isPlaced = given.every((piece) => piece.isOneField);
    const own = { ...call, pieces: isPlaced ? given : rest };
    appendAll(
      found,
      recipes.map((recipe) => recipeCall(recipe, own, names)),
    );
    if (recipes.length === 0) {
      return found;
    }
    if (!isPlaced) {
      return [...found, ...laterCalls(file, own, names)];
    }
    at += 1 + given.length;
  }
  return found;
}

/**
 * The recipes that the words after an unproven one may name (`just lint $X gen -it`): each gets
 * every word, as none has a known place.
 */
function laterCalls(file: JustFile, call: GraphCall, names: NamedPieces): TargetedCall[] {
  const words = call.pieces.flatMap((piece) => (piece.kind === "written" ? [piece.value] : []));
  const recipes = new Set(words.flatMap((word) => file.recipesNamed(recipeName(word))));
  const open = { ...call, pieces: call.pieces.map((piece) => ({ ...piece, isOneField: false })) };
  return [...recipes].map((recipe) => recipeCall(recipe, open, names));
}

/** The calls that a command line of just makes into the recipes of one justfile (above). */
export function callsInto(file: JustFile, { call, settings }: JustCall): TargetedCall[] {
  const names: NamedPieces = { variables: setVariables(file, settings) };
  return call.pieces.length === 0
    ? file.defaultRecipes.map((recipe) => recipeCall(recipe, call, names))
    : splitCalls(file, call, names);
}

/** The piece of an argument of a dependency: one word, whatever it holds. */
function argumentPiece(file: JustFile, value: JustValue, names: JustNames): ArgPiece {
  const written = file.text.slice(value.start, value.end);
  const { slots, isExact } = names.expressionSlots(written);
  const own = passedWords(names.expressionWords(written));
  const [slot] = slots;
  if (slot === undefined) {
    return { kind: "written", value: own.join(" "), isOneField: true };
  }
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
  return recipe.dependencies.flatMap((dependency) => {
    const call = {
      ...{ from: recipe.body, path: file.path, at: dependency.start },
      location: file.locate(dependency.start),
      pieces: dependency.arguments.map((value) => argumentPiece(file, value, names)),
      ...{ isSure: false, isEditable: false },
    };
    return recipesOf(recipeName(dependency.name)).map((one) =>
      recipeCall(one, call, { passes: "variables" }),
    );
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
  const values = [...parameters.keys()].map((name) => names.defaultText(name));
  const { start } = header;
  return [
    {
      ...{ from: undefined, path: file.path, at: start, location: file.locate(start) },
      pieces: values.map((value) => ({ kind: "written", value, isOneField: true })),
      ...{ isSure: false, isEditable: false },
    },
  ];
}

/** The hub call by which a call of a recipe the tool does not name may run this one. */
export const anyRecipeCall = (file: JustFile, recipe: JustRecipe): GraphCall => ({
  ...{ from: anyRecipeBody(file.path), path: file.path, at: 0, location: file.path },
  pieces: [{ kind: "forward", slot: ALL_WORDS, isSplit: false, isOneField: false }],
  names: { ...parametersOf(recipe), passes: "variables" },
  ...{ isSure: false, isEditable: false },
});
