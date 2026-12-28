import { isCommentLine } from "../domain/call-graph/text-line-calls.js";
import { isMap, isScalar, textEntries, valuesAt } from "../domain/config-tree.js";
import type { Change, ManualStep } from "../domain/migration-findings.js";
import { FLAG_RENAMES, MIGRATED_GENERATOR_COMMAND } from "../domain/package-names.js";
import { lastTakesAppended } from "../domain/project-commands.js";
import { readsPositional } from "../domain/shell-lexer/parameter-forms.js";
import { ownParsedCommands } from "../domain/shell-policy/parsed-commands.js";
import { documentCode, isMarkdownFile } from "./document-code.js";
import type { ShellTextKind } from "./file-migrations.js";
import { isNonRunFile } from "./non-run-files.js";
import type { DocumentReaders } from "./ports.js";
import { commentMarkOf } from "./project-file-names.js";
import type { CoversLine } from "./step-coverage.js";
import { readingFile } from "./tool-bugs.js";

/**
 * The other half of a mix (ADR-048, "Fail closed", accounting): old flags left on calls of
 * something the plan renamed. A package script whose renamed generator gets the words appended
 * to it, a make target whose renamed recipe line reads a variable, and a script file whose
 * renamed generator gets its positional words take what their callers pass. Where a final text
 * of the project calls one of them with an old flag (`npm run gen -- -it` in a Jenkinsfile,
 * `make gen F=-it`, `bash gen.sh -it` in a Tiltfile) and no step covers that line, the callee
 * gets a `caller-arguments` step at the call. The callers' own readers give these steps where
 * they read the file; this pass is the net for texts no reader models. In a Markdown document
 * only code is read.
 */

/** A planned file as the call scan sees it. */
export interface CallScanFile {
  readonly path: string;
  readonly text: string | undefined;
  readonly changes: readonly Change[];
  readonly shellKind: ShellTextKind | undefined;
  /** Whether a reader of the migration read the file: its own reader gives its callers' steps. */
  readonly isRead: boolean;
}

/** A renamed callable: the files that define it, and for a target the variables it reads. */
interface Callee {
  readonly paths: string[];
  readonly variables: Set<string>;
}

/** The renamed callables of the project by kind and name (above). */
interface Callables {
  readonly scripts: Map<string, Callee>;
  readonly targets: Map<string, Callee>;
  readonly files: Map<string, Callee>;
}

const SCRIPT_KEY_PREFIX = "scripts.";
const SCRIPTS_FIELD = "scripts";
const MANIFEST_NAME = "package.json";
const PATH_LINE_RE = /^(.*):(\d+)$/;
const PATH_SEPARATOR = "/";
const NEWLINE = "\n";
const NPM = "npm";
const END_OF_OPTIONS = "--";
const SCRIPT_RUNNERS: ReadonlySet<string> = new Set(["npm", "pnpm", "yarn", "bun"]);
const MAKE_PROGRAMS: ReadonlySet<string> = new Set(["make", "gmake", "$(MAKE)", `\${MAKE}`]);
/** The list operators that end one command of a line. */
const COMMAND_SEPARATOR_RE = /;|&&|\|\||\|/;
/** What separates the words of a command in any of the texts read: blanks, quotes, brackets. */
const WORD_SEPARATOR_RE = /[\s'"`(),[\]{}]+/;
/** The colon after the targets of a Makefile's rule header, and the mark of a comment. */
const RULE_COLON = ":";
const COMMENT_MARK = "#";
const BLANKS_RE = /\s+/;
/** A make variable a recipe line reads: `$(F)`, `${F}`. */
const MAKE_REFERENCE_RE = /\$[({]([A-Za-z_][\w.-]*)[)}]/g;
const RECIPE_PREFIX = "\t";
const VALUE_MARK = "=";

const baseName = (path: string): string => path.split(PATH_SEPARATOR).at(-1) ?? path;

function add(callees: Map<string, Callee>, name: string, path: string, variables: string[] = []) {
  const callee = callees.get(name) ?? { paths: [], variables: new Set<string>() };
  callee.paths.push(path);
  for (const variable of variables) {
    callee.variables.add(variable);
  }
  callees.set(name, callee);
}

/** The lines of a file that a renamed generator command of the plan is on. */
const renamedLines = (file: CallScanFile): number[] =>
  file.changes.flatMap((change) => {
    const placed = change.kind === "command-renamed" ? PATH_LINE_RE.exec(change.location) : null;
    return placed === null ? [] : [Number(placed[2])];
  });

/** The targets of the rule whose recipe holds a 1-based line of a Makefile. */
function ruleTargets(lines: readonly string[], line: number): string[] {
  for (let index = line - 2; index >= 0; index -= 1) {
    const text = lines[index] ?? "";
    if (text.startsWith(RECIPE_PREFIX) || text.trim() === "") {
      continue;
    }
    return headerTargets(text);
  }
  return [];
}

/**
 * The targets of a rule header: the words before its first colon, where that colon starts no
 * `:=` and the words hold no `=` (an assignment) and the line is no comment.
 */
function headerTargets(line: string): string[] {
  const colon = line.indexOf(RULE_COLON);
  const before = line.slice(0, Math.max(colon, 0));
  const isHeader =
    colon > 0 &&
    line[colon + 1] !== VALUE_MARK &&
    !before.includes(VALUE_MARK) &&
    !line.startsWith(COMMENT_MARK);
  return isHeader ? before.split(BLANKS_RE).filter(Boolean) : [];
}

/**
 * Whether the words a package manager appends to a script reach its renamed generator: they
 * are the last words of its last command, and that command runs the generator, not a command
 * after it (`… && echo ok`, `… | cat`) or a comment (`… # gen`).
 */
function isReceiver(text: string): boolean {
  const last = ownParsedCommands(text).at(-1) ?? [];
  const runsGenerator = last.some(({ value }) => value.includes(MIGRATED_GENERATOR_COMMAND));
  return runsGenerator && lastTakesAppended(text);
}

/** The scripts of a final package.json whose renamed generator gets its callers' words. */
function receiverScripts(file: CallScanFile, readers: DocumentReaders): string[] {
  const read = file.text === undefined ? undefined : readers.json.read(file.text);
  const [root] = read?.kind === "read" ? read.documents : [];
  const scripts = root !== undefined && isMap(root) ? valuesAt(root, SCRIPTS_FIELD) : [];
  const renamed = new Set(
    file.changes.flatMap((change) =>
      change.kind === "command-renamed" && change.location.startsWith(SCRIPT_KEY_PREFIX)
        ? [change.location.slice(SCRIPT_KEY_PREFIX.length)]
        : [],
    ),
  );
  return scripts
    .filter(isMap)
    .flatMap(textEntries)
    .flatMap(({ key, value }) =>
      renamed.has(key.value) && isScalar(value) && isReceiver(value.value) ? [key.value] : [],
    );
}

/** Adds the targets of a Makefile's renamed recipe lines, with the variables those lines read. */
function addTargets(callables: Callables, file: CallScanFile, lines: readonly number[]): void {
  const text = (file.text ?? "").split(NEWLINE);
  for (const line of lines) {
    const read = [...(text[line - 1] ?? "").matchAll(MAKE_REFERENCE_RE)].map((match) => match[1]);
    const variables = read.filter((name): name is string => name !== undefined);
    for (const target of variables.length === 0 ? [] : ruleTargets(text, line)) {
      add(callables.targets, target, file.path, variables);
    }
  }
}

/** Adds what one planned file defines that the plan renamed (above). */
function addCallables(callables: Callables, file: CallScanFile, readers: DocumentReaders): void {
  if (baseName(file.path) === MANIFEST_NAME) {
    for (const name of receiverScripts(file, readers)) {
      add(callables.scripts, name, file.path);
    }
    return;
  }
  const lines = renamedLines(file);
  if (lines.length === 0) {
    return;
  }
  if (file.shellKind === "script" && readsPositional(file.text ?? "")) {
    add(callables.files, baseName(file.path), file.path);
  } else if (file.shellKind === "makefile") {
    addTargets(callables, file, lines);
  }
}

/** The old flag a word passes: the flag itself, or `--flag=value`. */
function oldFlagOf(word: string): string | undefined {
  if (FLAG_RENAMES.has(word)) {
    return word;
  }
  const before = word.slice(0, Math.max(word.indexOf(VALUE_MARK), 0));
  return FLAG_RENAMES.has(before) ? before : undefined;
}

/** The old flags among words. */
const oldFlags = (words: readonly string[]): string[] =>
  words.flatMap((word) => {
    const flag = oldFlagOf(word);
    return flag === undefined ? [] : [flag];
  });

/** The old flags that `NAME=flag` words give the variables a target reads. */
function setFlags(words: readonly string[], variables: ReadonlySet<string>): string[] {
  return words.flatMap((word) => {
    const mark = word.indexOf(VALUE_MARK);
    const flag = word.slice(mark + 1);
    return mark > 0 && variables.has(word.slice(0, mark)) && FLAG_RENAMES.has(flag) ? [flag] : [];
  });
}

/** The callees one command calls with old flags, each with those flags. */
function commandCalls(words: readonly string[], callables: Callables): [Callee, string[]][] {
  const found: [Callee, string[]][] = [];
  const runner = words.findIndex((word) => SCRIPT_RUNNERS.has(word));
  const make = words.findIndex((word) => MAKE_PROGRAMS.has(word));
  for (const [index, word] of words.entries()) {
    const after = words.slice(index + 1);
    const script = runner >= 0 && index > runner ? callables.scripts.get(word) : undefined;
    const target = make >= 0 && index > make ? callables.targets.get(word) : undefined;
    const file = callables.files.get(baseName(word));
    if (script !== undefined) {
      // npm reads the options before `--` as its own; pnpm, yarn and bun pass them on.
      const end = after.indexOf(END_OF_OPTIONS);
      const passed = words[runner] !== NPM ? after : end < 0 ? [] : after.slice(end + 1);
      found.push([script, oldFlags(passed)]);
    }
    if (file !== undefined) {
      found.push([file, oldFlags(after)]);
    }
    if (target !== undefined) {
      found.push([target, setFlags(words.slice(make + 1), target.variables)]);
    }
  }
  return found.filter(([, flags]) => flags.length > 0);
}

/** The pieces of each line that hold commands: the whole line, or a document's code (above). */
const commandPieces = (path: string, lines: readonly string[]): string[][] =>
  isMarkdownFile(path) ? documentCode(lines) : lines.map((line) => [line]);

/** The callees that one line calls with old flags (above). */
function lineCalls(pieces: readonly string[], callables: Callables): [Callee, string[]][] {
  const commands = pieces.flatMap((piece) => piece.split(COMMAND_SEPARATOR_RE));
  return commands.flatMap((command) =>
    commandCalls(command.split(WORD_SEPARATOR_RE).filter(Boolean), callables),
  );
}

/** Adds the steps of the calls in one text (above) to the callees' steps. */
function addTextCalls(
  file: CallScanFile,
  callables: Callables,
  covers: CoversLine,
  steps: Map<string, ManualStep[]>,
): void {
  const { path, text } = file;
  if (text === undefined || (isNonRunFile(path, text) && !isMarkdownFile(path))) {
    return;
  }
  const lines = text.split(NEWLINE);
  const mark = commentMarkOf(path);
  for (const [index, pieces] of commandPieces(path, lines).entries()) {
    // A whole comment line runs nothing (text-line-calls.ts reads lines by the same rule).
    const isComment = isCommentLine(lines[index] ?? "", mark);
    if (pieces.length === 0 || isComment || covers(path, index + 1)) {
      continue;
    }
    const location = `${path}:${index + 1}`;
    for (const [callee, flags] of lineCalls(pieces, callables)) {
      const owner = callee.paths[0] ?? path;
      const step: ManualStep = { kind: "caller-arguments", location, flags: [...new Set(flags)] };
      steps.set(owner, [...(steps.get(owner) ?? []), step]);
    }
  }
}

/** A cheap test that a text may pass an old flag, before its lines are read. */
const mayPassOldFlag = (text: string): boolean =>
  [...FLAG_RENAMES.keys()].some((flag) => text.includes(flag));

/**
 * The `caller-arguments` steps of the calls of renamed callables with old flags that no step
 * covers, by the callee file that gets them (above). The callables are read only when an unread
 * text may pass an old flag: without such a caller no call needs them.
 */
export function callFlagSteps(
  files: readonly CallScanFile[],
  covers: CoversLine,
  readers: DocumentReaders,
): ReadonlyMap<string, readonly ManualStep[]> {
  const callers = files.filter(
    (file) => !file.isRead && file.text !== undefined && mayPassOldFlag(file.text),
  );
  const callables: Callables = { scripts: new Map(), targets: new Map(), files: new Map() };
  for (const file of callers.length === 0 ? [] : files) {
    readingFile(file.path, () => addCallables(callables, file, readers));
  }
  const steps = new Map<string, ManualStep[]>();
  for (const file of callers) {
    readingFile(file.path, () => addTextCalls(file, callables, covers, steps));
  }
  return steps;
}
