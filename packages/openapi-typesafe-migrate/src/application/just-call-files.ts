import type { JustCall } from "../domain/call-graph/just-line-calls.js";
import { inFolder, JUSTFILE_NAMES, type JustModules, justFolder } from "../domain/just-modules.js";
import type { JustSource } from "../domain/just-source.js";
import { projectPathFrom } from "../domain/relative-references.js";
import { lastSegment as baseName } from "./segment-index.js";

/**
 * The justfile that a command line of just runs, as the real just 1.60 finds it: the one its `-f`
 * names, else the first one from its folder (or its `-d`, or the folder in `just web/gen`) up. A
 * justfile with `set fallback` hands a recipe it does not have to the one above it.
 */

/** A call of just, the folder it runs in where the tool knows it, and the justfile it is in. */
export interface PlacedJustCall {
  readonly call: JustCall;
  readonly folder: string | undefined;
  /** The justfile whose recipe makes the call: what `justfile()` gives there. */
  readonly justfile: string | undefined;
}

/** What may move a recipe's shell out of the folder of its justfile. */
const MOVED_SHELL_RE = /\b(?:cd|pushd|popd|chdir)\b/;
const JUSTFILE_CALL_RE = /^\{\{[ \t]*justfile\([ \t]*\)[ \t]*\}\}/;
const FOLDER_CALL_RE = /^\{\{[ \t]*justfile_directory\([ \t]*\)[ \t]*\}\}\/?/;
/** Text that the shell or just fills when the call runs. */
const COMPUTED_RE = /[$`~*]|\{\{/;
const SEPARATOR = "/";

/** Where the shells of a recipe that the file at `path` writes run (above). */
export function runFolder(source: JustSource, path: string, text: string) {
  // A recipe of an import runs in the folder of the root; two roots give two folders.
  const justfile = source.rootOf(path);
  const isMoved = source.movesRecipes || MOVED_SHELL_RE.test(text);
  const folder = justfile === undefined || isMoved ? undefined : justFolder(justfile);
  // `justfile()` in a module gives the justfile that names it, not the module's own file.
  const isJustfile = justfile !== undefined && JUSTFILE_NAMES.includes(baseName(justfile));
  return { folder, justfile: isJustfile ? justfile : undefined };
}

/** The project path of a word that names a file or a folder, or undefined where it is not known. */
function pathOf(word: string, { folder, justfile }: PlacedJustCall): string | undefined {
  const own = justfile ?? "";
  const written =
    justfile === undefined
      ? word
      : word.replace(JUSTFILE_CALL_RE, own).replace(FOLDER_CALL_RE, inFolder(justFolder(own), ""));
  const from = written === word ? folder : "";
  return from === undefined || COMPUTED_RE.test(written)
    ? undefined
    : projectPathFrom(from, written);
}

/** The justfiles just reads from a folder up: the nearest, and those above it by `fallback`. */
function justfilesAbove(folder: string, modules: JustModules): string[] {
  const found: string[] = [];
  for (let at: string | undefined = folder; at !== undefined; ) {
    const here: string = at;
    const paths = JUSTFILE_NAMES.map((name) => inFolder(here, name));
    const path = paths.find((one) => modules.sourceOf(one) !== undefined);
    if (path !== undefined) {
      found.push(path);
      if (modules.sourceOf(path)?.hasFallback !== true) {
        return found;
      }
    }
    at = here === "" ? undefined : justFolder(here);
  }
  return found;
}

/** The folder part of a first word that names a recipe in another folder (`web/gen`). */
function recipeFolder({ call }: JustCall): string | undefined {
  const [first] = call.pieces;
  const end = first?.kind === "written" ? first.value.lastIndexOf(SEPARATOR) : -1;
  return first?.kind === "written" && end > 0 ? first.value.slice(0, end) : undefined;
}

/** The justfiles of the project that a call may run; none where the tool cannot tell (above). */
export function targetFiles(placed: PlacedJustCall, modules: JustModules): string[] {
  const { file, directory } = placed.call;
  if (file !== undefined) {
    const path = pathOf(file, placed);
    return path !== undefined && modules.sourceOf(path) !== undefined ? [path] : [];
  }
  const other = directory ?? recipeFolder(placed.call);
  const folder = other === undefined ? placed.folder : pathOf(other, placed);
  return folder === undefined ? [] : justfilesAbove(folder, modules);
}
