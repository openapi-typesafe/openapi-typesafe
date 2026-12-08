import type { ShellWord } from "../shell-word-parts.js";

/**
 * The directory stack of bash (`dirs`) as `cd`, `pushd` and `popd` change it (bash manual,
 * "Directory Stack Builtins"): the current folder first, then the folders `pushd` kept. `pushd
 * dir` puts a folder on top, `pushd` swaps the top two, `pushd +N` (`-N` from the end) turns the
 * stack until entry N is on top, `pushd -n dir` adds a folder under the top; `popd` takes the
 * top off, `popd +N` (`-N`) takes entry N off, and `-n` keeps the current folder; `dirs -c`
 * clears all but the current folder. A command bash refuses (an index past the stack, a `popd`
 * of the last entry) changes nothing.
 */

/** The folders one entry may be, or undefined where the tool does not know them. */
export type StackFolders = readonly string[] | undefined;

/** The entries of the stack, the current folder first. */
export type FolderStack = readonly StackFolders[];

/** The folders a target word names from the current folders, or undefined. */
export type TargetOf = (word: ShellWord, current: StackFolders) => StackFolders;

const CD = "cd";
const PUSHD = "pushd";
const POPD = "popd";
const DIRS = "dirs";
/** The option of `dirs` that clears the stack but for the current folder. */
const CLEAR = "-c";
const NO_CHANGE = "-n";
const INDEX_RE = /^[+-]\d+$/;
const FROM_END = "-";

/** The entry an index names (`+1` from the start, `-1` from the end), or undefined. */
function indexOf(value: string, stack: FolderStack): number | undefined {
  const count = Number(value.slice(1));
  const index = value.startsWith(FROM_END) ? stack.length - 1 - count : count;
  return index >= 0 && index < stack.length ? index : undefined;
}

/** The stack after a `pushd`, or undefined where the tool cannot read it. */
function pushed(args: readonly ShellWord[], stack: FolderStack, targetOf: TargetOf) {
  const [first, second, ...rest] = args;
  const [top, next, ...others] = stack;
  if (first === undefined) {
    return stack.length < 2 ? stack : [next, top, ...others];
  }
  if (first.value === NO_CHANGE && second !== undefined && rest.length === 0) {
    return [top, targetOf(second, top), ...stack.slice(1)];
  }
  if (second !== undefined) {
    return undefined;
  }
  if (INDEX_RE.test(first.value)) {
    const index = indexOf(first.value, stack);
    return index === undefined ? stack : [...stack.slice(index), ...stack.slice(0, index)];
  }
  return [targetOf(first, top), ...stack];
}

/** The stack after a `popd`, or undefined where the tool cannot read it. */
function popped(args: readonly ShellWord[], stack: FolderStack): FolderStack | undefined {
  const [first, ...rest] = args;
  if (rest.length > 0 || stack.length < 2) {
    return rest.length > 0 ? undefined : stack;
  }
  if (first === undefined) {
    return stack.slice(1);
  }
  if (first.value === NO_CHANGE) {
    return [stack[0], ...stack.slice(2)];
  }
  const index = INDEX_RE.test(first.value) ? indexOf(first.value, stack) : -1;
  if (index === -1) {
    return undefined;
  }
  return index === undefined ? stack : [...stack.slice(0, index), ...stack.slice(index + 1)];
}

/**
 * The stack after a command that changes the folder (`words`, its program first), or undefined
 * where the tool cannot read it.
 */
export function stackAfter(
  words: readonly ShellWord[],
  stack: FolderStack,
  targetOf: TargetOf,
): FolderStack | undefined {
  const [program, ...args] = words;
  if (program?.value === PUSHD) {
    return pushed(args, stack, targetOf);
  }
  if (program?.value === POPD) {
    return popped(args, stack);
  }
  if (program?.value === DIRS) {
    return args.some(({ value }) => value === CLEAR) ? stack.slice(0, 1) : stack;
  }
  if (program?.value !== CD) {
    return undefined;
  }
  const [target, ...rest] = args;
  const current = target === undefined || rest.length > 0 ? undefined : targetOf(target, stack[0]);
  return [current, ...stack.slice(1)];
}
