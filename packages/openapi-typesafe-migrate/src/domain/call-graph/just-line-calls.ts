import type { OpenEdge } from "../closed-set.js";
import { appendAll } from "../list-append.js";
import { expandsWord } from "../shell-policy/caller-arguments.js";
import type { ArgPiece } from "./caller-slots.js";
import type { BodyKey, GraphCall, NamedPieces } from "./graph-calls.js";
import type { JustEntry } from "./just-entry.js";
import type { JustFile, JustRecipe } from "./just-file.js";
import { anyRecipeBody, namedRecipeBody } from "./shell-bodies.js";

/**
 * The recipes that a command line of just runs (just-calls.ts), with the words each gets: just
 * gives a recipe as many words as it takes, and the next word names another recipe, or a module
 * whose recipe follows (`just lint ci gen -it`).
 */

/** A command line of just: its call, the words from its first recipe on, and what it sets. */
export interface JustCall {
  readonly call: GraphCall;
  readonly settings: readonly { readonly name: string; readonly piece: ArgPiece }[];
  /** The justfile and the folder that its options name (`-f`, `-d`), as written. */
  readonly file?: string | undefined;
  readonly directory?: string | undefined;
}

const HOLE_OPEN = "{{";
const MODULE_SEPARATOR = "::";
const FOLDER_SEPARATOR = "/";
/** Whether a name is one the tool does not see. */
const isUnseen = (name: string): boolean => expandsWord(name) || name.includes(HOLE_OPEN);
/** Whether a word is one name that the tool sees. */
const isName = (word: ArgPiece): word is Extract<ArgPiece, { kind: "written" }> =>
  word.kind === "written" && word.isOneField && !isUnseen(word.value);
/** The recipe that a path of modules ends in: `gen` of `ci::gen`. */
export const lastName = (path: string): string => path.split(MODULE_SEPARATOR).at(-1) ?? "";
const OPEN_WORDS: OpenEdge = "open-words";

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
export const parametersOf = ({ parameters, isPositional }: JustRecipe) => ({
  parameters,
  isPositional,
});

/** A call of a recipe with some of the words of a command line. */
export function recipeCall(recipe: JustRecipe, call: GraphCall, names: NamedPieces): TargetedCall {
  const read = { ...names, ...parametersOf(recipe) };
  return { body: recipe.body, call: { ...call, names: read, isSure: false, isEditable: false } };
}

/** Every word of a call at a place the tool does not know. */
const openPieces = (pieces: readonly ArgPiece[]): ArgPiece[] =>
  pieces.map((piece) => ({ ...piece, isOneField: false }));

/**
 * The call of a hub by a command line whose word at `at` names a recipe the tool does not see.
 * A word that may give several (`"$@"`) may hold the recipe's words too, and one that stands
 * before others (`just {{a}} gen`) may be an option or a setting.
 */
function unseenCall(body: BodyKey, call: GraphCall, at: number, names: NamedPieces): TargetedCall {
  const [word, ...rest] = call.pieces.slice(at);
  const isOne = word?.isOneField === true;
  const pieces = word === undefined || isOne ? rest : [word, ...rest];
  const edge = call.edge ?? (rest.length > 0 ? OPEN_WORDS : undefined);
  return { body, call: { ...call, pieces, names, edge, isSure: false, isEditable: false } };
}

/** The calls that the words from one recipe or module name on make, and where the next starts. */
interface NamedStep {
  readonly calls: readonly TargetedCall[];
  /** The index of the next name, or undefined where no later word has a known place. */
  readonly next: number | undefined;
  /** The justfile the next name is looked for in. */
  readonly entry: JustEntry;
}

/** The step of a word that names a module: the next name is one of its own. */
function moduleStep(entry: JustEntry, call: GraphCall, at: number): NamedStep {
  const isLast = at === call.pieces.length - 1;
  const none = { ...call, pieces: [] };
  const defaults = isLast ? entry.defaultRecipes.map((one) => recipeCall(one, none, {})) : [];
  return { calls: defaults, next: at + 1, entry };
}

/** The step of the word at `at`, which `current`, the root or a module it names, reads. */
function namedStep(
  root: JustEntry,
  current: JustEntry,
  call: GraphCall,
  { at, names }: { readonly at: number; readonly names: NamedPieces },
): NamedStep {
  const word = call.pieces[at] as ArgPiece;
  // What a call sets is a variable of the root, not of a module it names.
  const own = current === root ? names : {};
  const end = { next: undefined, entry: root };
  if (!isName(word)) {
    return { calls: [unseenCall(anyRecipeBody(current.file.path), call, at, own)], ...end };
  }
  const recipes = current.recipesNamed(word.value);
  const module = recipes.length === 0 ? current.moduleNamed(word.value) : undefined;
  if (recipes.length === 0) {
    return module === undefined ? { calls: [], ...end } : moduleStep(module, call, at);
  }
  const most = Math.max(...recipes.map(({ maxArguments }) => maxArguments));
  const given = call.pieces.slice(at + 1, at + 1 + most);
  const isPlaced = given.every((piece) => piece.isOneField);
  const ownCall = { ...call, pieces: isPlaced ? given : call.pieces.slice(at + 1) };
  const calls = recipes.map((recipe) => recipeCall(recipe, ownCall, own));
  return isPlaced
    ? { calls, next: at + 1 + given.length, entry: root }
    : { calls: [...calls, ...laterCalls(root, ownCall, names)], ...end };
}

/** The words that name recipes, and how the words of a command line are split among them. */
function splitCalls(root: JustEntry, call: GraphCall, names: NamedPieces): TargetedCall[] {
  const found: TargetedCall[] = [];
  let entry = root;
  for (let at: number | undefined = 0; at !== undefined && at < call.pieces.length; ) {
    const step: NamedStep = namedStep(root, entry, call, { at, names });
    appendAll(found, step.calls);
    entry = step.entry;
    at = step.next;
  }
  return found;
}

/**
 * The recipes that the words after an unproven one may name (`just lint $X gen -it`): each gets
 * every word, as none has a known place.
 */
function laterCalls(entry: JustEntry, call: GraphCall, names: NamedPieces): TargetedCall[] {
  const words = call.pieces.flatMap((piece) => (piece.kind === "written" ? [piece.value] : []));
  const recipes = new Set(words.flatMap((word) => entry.recipesNamed(word)));
  const open = { ...call, pieces: openPieces(call.pieces) };
  return [...recipes].map((recipe) => recipeCall(recipe, open, names));
}

/** The calls that a command line of just makes into the recipes of one justfile (above). */
export function callsInto(entry: JustEntry, { call, settings }: JustCall): TargetedCall[] {
  const names: NamedPieces = { variables: setVariables(entry.file, settings) };
  return call.pieces.length === 0
    ? entry.defaultRecipes.map((recipe) => recipeCall(recipe, call, names))
    : splitCalls(entry, { ...call, pieces: namedPieces(call.pieces) }, names);
}

/** The words of a call from its recipe on, without the folder before the first (`web/gen`). */
function namedPieces([first, ...rest]: readonly ArgPiece[]): readonly ArgPiece[] {
  if (first?.kind !== "written") {
    return first === undefined ? [] : [first, ...rest];
  }
  const value = first.value.slice(first.value.lastIndexOf(FOLDER_SEPARATOR) + 1);
  return [{ ...first, value }, ...rest];
}

/** What the names in a call may be, in any justfile of the project. */
export interface KnownNames {
  readonly isRecipe: (name: string) => boolean;
  readonly isModule: (name: string) => boolean;
}

/** The name of the hub that a call with no recipe runs. */
export const NO_NAME = "";

/**
 * The calls of a command line whose justfile the tool does not know: into the hub of each name
 * it may run, which every justfile's recipes of that name read, so a call is read once and not
 * once per justfile. What it sets may be any variable there.
 */
export function hubCalls({ call, settings }: JustCall, known: KnownNames): TargetedCall[] {
  const names: NamedPieces =
    settings.length === 0 ? {} : { anyVariable: settings.map(({ piece }) => piece) };
  const pieces = namedPieces(call.pieces);
  const base = { ...call, names, isSure: false, isEditable: false };
  const isModule = (word: ArgPiece) =>
    isName(word) && known.isModule(word.value) && !known.isRecipe(word.value);
  const first = pieces.findIndex((word) => !isModule(word));
  const word = pieces[first];
  if (word === undefined) {
    return [{ body: namedRecipeBody(NO_NAME), call: { ...base, pieces: [] } }];
  }
  if (!isName(word)) {
    return [unseenCall(anyRecipeBody(NO_NAME), { ...call, pieces }, first, names)];
  }
  const rest = pieces.slice(first + 1);
  const name = lastName(word.value);
  return [
    { body: namedRecipeBody(name), call: { ...base, pieces: rest } },
    ...laterHubs(name, { ...base, pieces: rest }, known),
  ];
}

/** The hubs of the names that stand among the words of a recipe: each gets every word. */
function laterHubs(name: string, call: GraphCall, known: KnownNames): TargetedCall[] {
  const words = call.pieces.flatMap((one) => (isName(one) ? [lastName(one.value)] : []));
  const later = new Set(words.filter((one) => one !== name && known.isRecipe(one)));
  const open = later.size === 0 ? call : { ...call, pieces: openPieces(call.pieces) };
  return [...later].map((one) => ({ body: namedRecipeBody(one), call: open }));
}
