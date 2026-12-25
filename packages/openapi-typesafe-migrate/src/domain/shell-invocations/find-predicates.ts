import type { ShellWord } from "../shell-word-parts.js";

/**
 * The names of the files a find's expression lets reach the action after it (round 25), read
 * with find's grammar: `!` and `-not` bind tightest, then the implied or written `-a`, then
 * `-o` and `,`, and parentheses group. The answer may hold more files than find runs, never
 * fewer: a set of `-name` patterns, or every file (undefined) where the tool cannot tell, as
 * after `-not -name x`, `-iname`, `-path` or a pattern the shell expands. An `-a` keeps the
 * patterns of one side; an `-o` joins both sides; the action at the end gets the conjunction of
 * the tests before it in its group and in the groups around it.
 */

/** File names as `-name` patterns, or undefined for any file. */
export type FileNames = readonly string[] | undefined;

const NAME_TEST = "-name";
const NOT_OPERATORS: ReadonlySet<string> = new Set(["!", "-not"]);
const OR_OPERATORS: ReadonlySet<string> = new Set(["-o", "-or", ","]);
const AND_OPERATORS: ReadonlySet<string> = new Set(["-a", "-and"]);
const OPEN_GROUP = "(";
const CLOSE_GROUP = ")";
/** The tests and actions whose next word is their argument, not an operator. */
const WITH_ARGUMENT: ReadonlySet<string> = new Set([
  ...["-name", "-iname", "-path", "-ipath", "-wholename", "-iwholename", "-lname", "-ilname"],
  ...["-regex", "-iregex", "-regextype", "-type", "-xtype", "-maxdepth", "-mindepth"],
  ...["-newer", "-anewer", "-cnewer", "-size", "-mtime", "-atime", "-ctime", "-mmin"],
  ...["-amin", "-cmin", "-user", "-group", "-uid", "-gid", "-perm", "-links", "-inum"],
  ...["-samefile", "-fstype", "-printf", "-fprint", "-fprint0", "-fls", "-used", "-context"],
]);
/** Glob characters a `-name` pattern keeps, which find matches: any other expansion is unknown. */
const SHELL_EXPANDING_RE = /[$`{~]/;
const OUTER_QUOTES_RE = /^'|'$/g;

/** The names that both sides let through: either side holds them all, so the narrower one. */
const both = (left: FileNames, right: FileNames): FileNames => left ?? right;
/** The names that either side lets through. */
const either = (left: FileNames, right: FileNames): FileNames =>
  left === undefined || right === undefined ? undefined : [...left, ...right];

/**
 * One group being read: the context around it, its finished alternatives, its conjunction, and
 * whether a `!` before it negates it (it then lets through any file, as far as names go).
 */
interface Group {
  readonly context: FileNames;
  readonly isNegated: boolean;
  alternatives: FileNames | null;
  current: FileNames;
}

const newGroup = (context: FileNames, isNegated: boolean): Group => ({
  context,
  isNegated,
  alternatives: null,
  current: context,
});

/** The names one test lets through: a `-name` pattern; any file for every other test. */
function testNames(test: string, argument: ShellWord | undefined): FileNames {
  const pattern = argument?.raw.replace(OUTER_QUOTES_RE, "") ?? "";
  const isKnown = test === NAME_TEST && argument !== undefined && !SHELL_EXPANDING_RE.test(pattern);
  return isKnown ? [argument.value] : undefined;
}

/** Ends a group: its value is its alternatives joined with its conjunction. */
const groupValue = (group: Group): FileNames =>
  group.alternatives === null ? group.current : either(group.alternatives, group.current);

/** Reads one operator, `isNegated` after a `!`; false for a word that is no operator. */
function readOperator(value: string, groups: Group[], isNegated: boolean): boolean {
  const group = groups.at(-1) as Group;
  if (OR_OPERATORS.has(value)) {
    group.alternatives = groupValue(group);
    group.current = group.context;
  } else if (value === OPEN_GROUP) {
    groups.push(newGroup(group.current, isNegated));
  } else if (value === CLOSE_GROUP && groups.length > 1) {
    groups.pop();
    const outer = groups.at(-1) as Group;
    outer.current = both(outer.current, group.isNegated ? undefined : groupValue(group));
  } else {
    return AND_OPERATORS.has(value);
  }
  return true;
}

/** The words that end the command of an action (`-exec … \;` or `-exec … {} +`). */
const ACTION_ENDS: ReadonlySet<string> = new Set([";", "+"]);

/** The index of the last word of the action that starts at `index`. */
function actionEnd(words: readonly ShellWord[], index: number): number {
  let end = index + 1;
  while (end < words.length && !ACTION_ENDS.has(words[end]?.value ?? "")) {
    end += 1;
  }
  return end;
}

/** Reads one test at `index` into the innermost group; gives the index of its last word. */
function readTest(words: readonly ShellWord[], index: number, groups: Group[], isNegated: boolean) {
  const value = words[index]?.value ?? "";
  const hasArgument = WITH_ARGUMENT.has(value);
  const names = testNames(value, hasArgument ? words[index + 1] : undefined);
  const group = groups.at(-1) as Group;
  // A negated test lets through the files it does not match: any file, as far as names go.
  group.current = both(group.current, isNegated ? undefined : names);
  return index + (hasArgument ? 1 : 0);
}

/**
 * The file names that reach each action of a find's expression `words` (above), in order, whose
 * actions start with a word of `actions` (`-exec`): an action gets the conjunction it ends,
 * with the groups around it. An action's own words are no tests. One pass over the words.
 */
export function actionNames(
  words: readonly ShellWord[],
  actions: ReadonlySet<string>,
): FileNames[] {
  const groups: Group[] = [newGroup(undefined, false)];
  const atActions: FileNames[] = [];
  let isNegated = false;
  for (let index = 0; index < words.length; index += 1) {
    const value = words[index]?.value ?? "";
    if (actions.has(value)) {
      atActions.push((groups.at(-1) as Group).current);
      index = actionEnd(words, index);
      isNegated = false;
    } else if (NOT_OPERATORS.has(value)) {
      isNegated = !isNegated;
    } else if (readOperator(value, groups, isNegated)) {
      isNegated = false;
    } else {
      index = readTest(words, index, groups, isNegated);
      isNegated = false;
    }
  }
  return atActions;
}
