import { referenceEnd, type TextRange } from "./make-line-text.js";
import { readMakeLines } from "./make-lines.js";
import { isOrderFixed } from "./make-wildcards.js";

/**
 * Whether the order make reads the files of one wildcard in can change what it reads. Make reads
 * them in the order of its locale, which is not the same in every locale for most names
 * (make-wildcards.ts). The order matters only between files that touch one name: one sets a
 * variable that the other sets or names outside its recipes, in a reference or a conditional
 * (make expands the recipes after it has read every file), or both have a recipe for one target.
 * A file with an include line or an `$(eval …)` call may set any variable, so it touches every
 * name. Files that touch no name in common, such as `docker.mk` setting `DC` and
 * `docker-dev.mk` setting `DEV`, give the same values in any order.
 *
 * The files that touch one name keep the byte order of the group; their order is the same in
 * every locale when each one and the next keep it (`isOrderFixed`).
 */

/** A file of a group: its project path and its text. */
export interface GroupFile {
  readonly path: string;
  readonly text: string;
}

/** The names a file touches. */
interface TouchedNames {
  readonly sets: readonly string[];
  readonly references: ReadonlySet<string>;
  /**
   * The targets of rules with a recipe: a later recipe replaces an earlier one. A rule without
   * one (`.PHONY: lint`) only adds prerequisites, in any order.
   */
  readonly targets: readonly string[];
  /** Whether the file may set any variable: it includes a file or evaluates text. */
  readonly isOpen: boolean;
}

const DOLLAR = "$";
const BLANK = " ";
const LINE_BREAK = "\n";
/** A call of `eval`, whose text make reads as Makefile lines. */
const EVAL_CALL_RE = /\$[({]eval[ \t]/;
/** A word of a reference that may be a variable name, also in a call (`$(call F,x)`). */
const NAME_RE = /[^\s$(){},:=%]+/g;

/** The text with the ranges blanked, each as long as it was. */
function withoutRanges(text: string, ranges: readonly TextRange[]): string {
  const parts: string[] = [];
  let copiedUpTo = 0;
  for (const { start, end } of ranges) {
    parts.push(text.slice(copiedUpTo, start), BLANK.repeat(Math.max(end - start, 0)));
    copiedUpTo = Math.max(copiedUpTo, end);
  }
  parts.push(text.slice(copiedUpTo));
  return parts.join("");
}

/** Every word that a reference of the text names, nested ones and call arguments too. */
function referencedWords(text: string): Set<string> {
  const words = new Set<string>();
  for (let at = text.indexOf(DOLLAR); at !== -1; ) {
    const end = referenceEnd(text, at, text.length);
    for (const word of text.slice(at + 1, end).matchAll(NAME_RE)) {
      words.add(word[0]);
    }
    at = text.indexOf(DOLLAR, end);
  }
  return words;
}

/** Every word of the conditional lines of a text (`ifdef GEN`, `ifeq ($(GEN),x)`). */
function conditionalWords(text: string, starts: readonly number[]): string[] {
  return starts.flatMap((start) => {
    const end = text.indexOf(LINE_BREAK, start);
    return [...text.slice(start, end === -1 ? text.length : end).matchAll(NAME_RE)].map(
      (word) => word[0],
    );
  });
}

/** The names a file touches, outside its recipes. */
function touchedNames(text: string): TouchedNames {
  const lines = readMakeLines(text);
  const recipes = lines.rules.flatMap((rule) => rule.recipes);
  const read = withoutRanges(text, recipes);
  const exported = lines.exports.flatMap((line) => line.names);
  const conditions = conditionalWords(
    text,
    lines.conditionals.map(({ start }) => start),
  );
  return {
    sets: [...lines.assignments.map((assignment) => assignment.name), ...exported],
    references: new Set([...referencedWords(read), ...conditions]),
    targets: lines.rules.flatMap((rule) => (rule.recipes.length > 0 ? rule.targets : [])),
    isOpen: lines.includes.length > 0 || EVAL_CALL_RE.test(read),
  };
}

/** Add a path to the list of a key, once. */
function addTo(found: Map<string, string[]>, key: string, path: string): void {
  const paths = found.get(key) ?? [];
  if (paths.at(-1) !== path) {
    paths.push(path);
  }
  found.set(key, paths);
}

/** The paths that touch each variable name a file sets, and those that have each target. */
function pathsByName(touched: readonly { path: string; names: TouchedNames }[]) {
  const setNames = new Set(touched.flatMap(({ names }) => names.sets));
  const byVariable = new Map<string, string[]>();
  const byTarget = new Map<string, string[]>();
  for (const { path, names } of touched) {
    for (const name of [...names.sets, ...names.references].filter((one) => setNames.has(one))) {
      addTo(byVariable, name, path);
    }
    for (const target of names.targets) {
      addTo(byTarget, target, path);
    }
  }
  return [byVariable, byTarget];
}

/** Whether make reads the same values and rules from a group whatever order it reads it in. */
export function isGroupOrderFree(files: readonly GroupFile[]): boolean {
  const touched = files.map((file) => ({ path: file.path, names: touchedNames(file.text) }));
  if (touched.length > 1 && touched.some(({ names }) => names.isOpen)) {
    return false;
  }
  return pathsByName(touched).every((byName) =>
    [...byName.values()].every((paths) => isOrderFixed(paths)),
  );
}
