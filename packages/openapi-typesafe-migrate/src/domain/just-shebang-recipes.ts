import type { RecipeHeader } from "./just-recipe-parameters.js";
import { commandLineWords, isCommandLineShell } from "./program-shells.js";
import { isWindowsShellProgram } from "./windows-shells.js";

/**
 * The program that runs the body of each justfile recipe. A body that starts with a shebang
 * (`#!/usr/bin/env python3`) and the body of a `[script]` recipe (`[script("python3")]`, else
 * the `script-interpreter` setting) are scripts that just writes to a file and runs whole; the
 * lines of any other recipe run one by one with the `shell` setting (`sh -cu` by default). A body
 * for a program other than a shell is code of that language, so the migration does not read it
 * as commands (the `script-not-shell` rule of other-programs.ts).
 */

/** The body of a recipe, and the program that runs it as its file names that program. */
export interface RecipeProgram {
  readonly start: number;
  readonly end: number;
  /** The offset that a step names: the shebang, else the first line of the body. */
  readonly place: number;
  /** The words of the program, as the setting, attribute or shebang gives them. */
  readonly words: readonly string[];
  /** The program as a step names it: its words, joined by blanks. */
  readonly program: string;
  /** Whether the program runs the body whole (a shebang or `[script]` recipe). */
  readonly isWhole: boolean;
}

const LINE_BREAK = "\n";
const SHEBANG = "#!";
/** A line of a recipe body: indented, or blank inside the body. */
const BODY_LINE_RE = /^(?:[ \t][^\n]*|[ \t]*\r?)$/;
/** The program of `just` when no setting names one: `sh -cu` for lines, `sh -eu` for scripts. */
const DEFAULT_PROGRAM = "sh";
/**
 * The start of `set shell := ["python3", "-c"]`, up to the `[` of its list. The list is cut out
 * in code, up to its `]` or the end of the line: a pattern for the whole setting backtracks
 * squarely on many settings left open.
 */
const SHELL_SETTING_RE = /^set[ \t]+shell[ \t]*:=[ \t]*\[/m;
const INTERPRETER_SETTING_RE = /^set[ \t]+script-interpreter[ \t]*:=[ \t]*\[/m;
/** The shell of the recipe lines on Windows: `set windows-shell := ["cmd.exe", "/c"]`. */
const WINDOWS_SHELL_SETTING_RE = /^set[ \t]+windows-shell[ \t]*:=[ \t]*\[/m;
/** `set windows-powershell` (also `:= true`): PowerShell runs the recipe lines on Windows. */
const WINDOWS_POWERSHELL_RE = /^set[ \t]+windows-powershell(?:[ \t]*:=[ \t]*true)?[ \t]*$/m;
const LIST_END = "]";
/** A string of a just list, quoted either way, its text in group 1 or 2. */
const QUOTED_ITEM_RE = /"([^"]*)"|'([^']*)'/g;
/** An attribute line above a recipe: `[script]`, `[private, script('python3')]`. */
const ATTRIBUTE_LINE_RE = /^[ \t]*\[[^\n]*\][ \t]*\r?$/;
/** The name of the `script` attribute at the start of an item of an attribute line. */
const SCRIPT_NAME_RE = /[[,][ \t]*script(?![\w-])/g;
/** The arguments of an attribute, `("python3", "-u")`, in group 1. */
const SCRIPT_ARGUMENTS_RE = /^[ \t]*\(([^)]*)\)$/;
/** What may end an attribute item: blanks, then the next item or the end of the list. */
const ITEM_END_RE = /[ \t]*[\],]/y;
const ARGUMENTS_END = ")";

/** Whether an attribute item ends at `offset` of `line`. */
function endsItem(line: string, offset: number): boolean {
  ITEM_END_RE.lastIndex = offset;
  return ITEM_END_RE.test(line);
}

/** The strings of a just list (`"bash", '-c'`), in order. */
const quotedItems = (list: string): string[] =>
  [...list.matchAll(QUOTED_ITEM_RE)].map((item) => item[1] ?? item[2] ?? "");

/**
 * The `script` attribute of an attribute line: the words of its program, none when it names
 * none, undefined without one. Each `)` that closes arguments is looked up once, so the scan
 * stays linear (a single regular expression for the whole item backtracks on
 * `[script(',script(',…`).
 */
function scriptAttributeOf(line: string): readonly string[] | undefined {
  SCRIPT_NAME_RE.lastIndex = 0;
  for (let name = SCRIPT_NAME_RE.exec(line); name !== null; name = SCRIPT_NAME_RE.exec(line)) {
    const after = SCRIPT_NAME_RE.lastIndex;
    if (endsItem(line, after)) {
      return [];
    }
    const close = line.indexOf(ARGUMENTS_END, after);
    if (close === -1) {
      return undefined;
    }
    const words = quotedItems(SCRIPT_ARGUMENTS_RE.exec(line.slice(after, close + 1))?.[1] ?? "");
    if (words.length > 0 && endsItem(line, close + 1)) {
      return words;
    }
    SCRIPT_NAME_RE.lastIndex = close + 1;
  }
  return undefined;
}

/** The offset after the line break that ends the line at `offset`, or the end of the text. */
function nextLineStart(text: string, offset: number): number {
  const lineBreak = text.indexOf(LINE_BREAK, offset);
  return lineBreak === -1 ? text.length : lineBreak + 1;
}

/** The end of the body that starts at `start`: before the first line that is not a body line. */
function bodyEnd(text: string, start: number): number {
  let end = start;
  while (end < text.length) {
    const lineEnd = nextLineStart(text, end);
    if (!BODY_LINE_RE.test(text.slice(end, lineEnd).replace(LINE_BREAK, ""))) {
      break;
    }
    end = lineEnd;
  }
  return end;
}

/**
 * The program of the `script` attribute of a recipe, from the attribute lines right above its
 * header: the one it names, else the interpreter setting; undefined without the attribute.
 */
function scriptAttribute(text: string, header: RecipeHeader, interpreter: readonly string[]) {
  for (let lineEnd = header.start - 1; text[lineEnd] === LINE_BREAK; ) {
    const lineStart = text.lastIndexOf(LINE_BREAK, lineEnd - 1) + 1;
    const line = text.slice(lineStart, lineEnd);
    if (!ATTRIBUTE_LINE_RE.test(line)) {
      return undefined;
    }
    const words = scriptAttributeOf(line);
    if (words !== undefined) {
      return words.length === 0 ? interpreter : words;
    }
    lineEnd = lineStart - 1;
  }
  return undefined;
}

/** The settings of a justfile that name the programs of its recipes. */
interface JustPrograms {
  readonly shell: readonly string[];
  readonly interpreter: readonly string[];
}

/** The words of a setting's list, or the default program when it sets none. */
function settingWords(text: string, setting: RegExp): readonly string[] {
  const words = quotedItems(settingList(text, setting));
  return words.length > 0 ? words : [DEFAULT_PROGRAM];
}

/** The text of a setting's list, between its `[` and `]`; empty without one on the line. */
function settingList(text: string, setting: RegExp): string {
  const found = setting.exec(text);
  if (found === null) {
    return "";
  }
  const start = found.index + found[0].length;
  const lineEnd = text.indexOf(LINE_BREAK, start);
  const line = text.slice(start, lineEnd === -1 ? text.length : lineEnd);
  const end = line.indexOf(LIST_END);
  return end === -1 ? "" : line.slice(0, end);
}

/**
 * Whether cmd.exe or PowerShell runs the recipe lines of a justfile where it runs at all: its
 * `windows-shell` or `windows-powershell` setting, else a `shell` setting that names one. A
 * Windows path in such a line is written for Windows, where that shell reads it.
 */
export function isWindowsRecipeShell(text: string): boolean {
  if (WINDOWS_POWERSHELL_RE.test(text)) {
    return true;
  }
  const windows = quotedItems(settingList(text, WINDOWS_SHELL_SETTING_RE));
  return isWindowsShellProgram(
    windows.length > 0 ? windows : quotedItems(settingList(text, SHELL_SETTING_RE)),
  );
}

const justPrograms = (text: string): JustPrograms => ({
  shell: settingWords(text, SHELL_SETTING_RE),
  interpreter: settingWords(text, INTERPRETER_SETTING_RE),
});

/** A recipe body and the words of its program. */
const bodyProgram = (
  body: RecipeBody,
  words: readonly string[],
  isWhole: boolean,
): RecipeProgram => ({
  ...body,
  words,
  program: words.join(" "),
  isWhole,
});

/** The places of a recipe body: its span, and the offset that a step names. */
interface RecipeBody {
  readonly start: number;
  readonly end: number;
  readonly place: number;
}

/** The program of the recipe of a header, and its body. */
function recipeProgram(text: string, header: RecipeHeader, programs: JustPrograms): RecipeProgram {
  const start = nextLineStart(text, header.end);
  const end = bodyEnd(text, start);
  const body = text.slice(start, end);
  const firstLine = body.trimStart().split(LINE_BREAK)[0]?.trim() ?? "";
  const place = start + body.length - body.trimStart().length;
  const script = scriptAttribute(text, header, programs.interpreter);
  if (script !== undefined) {
    return bodyProgram({ start, end, place }, script, true);
  }
  if (firstLine.startsWith(SHEBANG)) {
    return bodyProgram(
      { start, end, place },
      commandLineWords(firstLine.slice(SHEBANG.length)),
      true,
    );
  }
  return bodyProgram({ start, end, place }, programs.shell, false);
}

/** The program of each recipe of a justfile. */
const recipePrograms = (text: string, headers: readonly RecipeHeader[]): RecipeProgram[] => {
  const programs = justPrograms(text);
  return headers.map((header) => recipeProgram(text, header, programs));
};

/** The recipes of a justfile that a program other than a shell runs. */
export const otherProgramRecipes = (
  text: string,
  headers: readonly RecipeHeader[],
): RecipeProgram[] =>
  recipePrograms(text, headers).filter((recipe) => !isCommandLineShell(recipe.words));

/** The bodies of the recipes of a justfile that one shell reads whole (shebang, `[script]`). */
export const shellScriptBodies = (
  text: string,
  headers: readonly RecipeHeader[],
): RecipeProgram[] =>
  recipePrograms(text, headers).filter(
    (recipe) => recipe.isWhole && isCommandLineShell(recipe.words),
  );
