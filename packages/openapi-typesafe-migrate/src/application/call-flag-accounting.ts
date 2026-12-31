import { pushTo } from "../domain/list-append.js";
import type { Change, ManualStep } from "../domain/migration-findings.js";
import { FLAG_RENAMES, MIGRATED_GENERATOR_COMMAND } from "../domain/package-names.js";
import { tomlCommands } from "../domain/toml-commands.js";
import type { ShellTextKind } from "./file-migrations.js";
import { CalledNames, type FlaggedCall } from "./reached-call-flags.js";
import type { ReachedCallee, ReachedCallees } from "./reached-callees.js";
import { type ScannedCommand, scannedCommands } from "./scanned-commands.js";
import { lastSegment } from "./segment-index.js";
import type { CoversLine } from "./step-coverage.js";
import { readingFile } from "./tool-bugs.js";

/**
 * The check at the exit of a plan for the other half of a mix (ADR-048, "Fail closed",
 * accounting): old flags left on calls of what the plan renamed. The call graph says which
 * scripts, files, recipes and functions pass words to a renamed generator (reached-callees.ts);
 * a command of any text file that gives one of them an old flag (`npm run gen -- -it` in a
 * README, `$PM gen -it` in a script) needs a step or an answer record of the graph (seen-flags.ts),
 * else the generator's file gets a `caller-arguments` step. A make target whose recipe reads a
 * variable is a callee of the same kind, found here since make is not in the graph, and so is a
 * task of mise, poe or pixi (`mise run gen -it`, `depends = ["gen -it"]`).
 */

/** A planned file as the call scan sees it. */
export interface CallScanFile {
  readonly path: string;
  readonly text: string | undefined;
  readonly changes: readonly Change[];
  readonly shellKind: ShellTextKind | undefined;
}

/** A make target with a renamed recipe line: its Makefile, and the variables that line reads. */
interface Target {
  readonly path: string;
  readonly variables: ReadonlySet<string>;
}

const PATH_LINE_RE = /^(.*):(\d+)$/;
const KEY_SEPARATOR = "\u0000";
const NEWLINE = "\n";
const MAKE_PROGRAMS: ReadonlySet<string> = new Set(["make", "gmake"]);
/** The colon after the targets of a Makefile's rule header, and the mark of a comment. */
const RULE_COLON = ":";
const COMMENT_MARK = "#";
const BLANKS_RE = /\s+/;
const TOML_FILE_RE = /\.toml$/;
/** A make variable a recipe line reads: `$(F)`, `${F}`. */
const MAKE_REFERENCE_RE = /\$[({]([A-Za-z_][\w.-]*)[)}]/g;
const RECIPE_PREFIX = "\t";
const VALUE_MARK = "=";
const FLAG_MARK = "-";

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

/** Adds the targets of a Makefile's renamed recipe lines, with the variables those lines read. */
function addTargets(targets: Map<string, Target>, file: CallScanFile): void {
  const text = (file.text ?? "").split(NEWLINE);
  for (const line of renamedLines(file)) {
    const read = [...(text[line - 1] ?? "").matchAll(MAKE_REFERENCE_RE)].map((match) => match[1]);
    const variables = read.filter((name): name is string => name !== undefined);
    for (const name of variables.length === 0 ? [] : ruleTargets(text, line)) {
      const known = targets.get(name) ?? { path: file.path, variables: new Set() };
      const joined = new Set([...known.variables, ...variables]);
      targets.set(name, { path: known.path, variables: joined });
    }
  }
}

/** The tasks of a TOML file that run a renamed generator: a runner gives them more words. */
function taskCallees({ path, text, changes }: CallScanFile): ReachedCallee[] {
  const isRenamed =
    TOML_FILE_RE.test(path) && changes.some(({ kind }) => kind === "command-renamed");
  const names = tomlCommands(isRenamed ? (text ?? "") : "").flatMap(({ task, value }) =>
    task !== undefined && value.includes(MIGRATED_GENERATOR_COMMAND) ? [task] : [],
  );
  const place = { paths: new Set([path]), owner: path, isAnswered: () => false };
  return [...new Set(names)].map((name) => ({ kind: "task", name, ...place }));
}

/**
 * The old flags that `NAME=flag` words give the variables a target reads. The scan parts words at
 * quotes, so the flags right after one are of its value too (`F='--enum -it'`).
 */
function setFlags(words: readonly string[], variables: ReadonlySet<string>): string[] {
  const flags: string[] = [];
  let isValue = false;
  for (const word of words) {
    const mark = word.startsWith(FLAG_MARK) ? -1 : word.indexOf(VALUE_MARK);
    const isSet = mark > 0 && variables.has(word.slice(0, mark));
    const text = word.slice(mark + 1);
    isValue = (isSet || (isValue && mark < 0)) && (text === "" || text.startsWith(FLAG_MARK));
    if (isValue && FLAG_RENAMES.has(text)) {
      flags.push(text);
    }
  }
  return flags;
}

/** The targets that one command calls with an old flag for a variable they read. */
function targetCalls({ words }: ScannedCommand, targets: ReadonlyMap<string, Target>) {
  const make = words.findIndex((word) => MAKE_PROGRAMS.has(word));
  const after = make < 0 ? [] : words.slice(make + 1);
  return after.flatMap((word): [string, readonly string[]][] => {
    const target = targets.get(word);
    const flags = target === undefined ? [] : setFlags(after, target.variables);
    return target === undefined || flags.length === 0 ? [] : [[target.path, flags]];
  });
}

/** Whether no answer record is of a flagged call at its place in a command. */
function isUnanswered(path: string, { lines, offsets }: ScannedCommand, call: FlaggedCall) {
  const { callee, word, index, flags } = call;
  const locations = new Set([lines[0], lines[index]].map((line) => `${path}:${line}`));
  const place = { path, at: offsets[index] ?? 0, locations };
  return !(call.isAnswerable && callee.isAnswered(place, word, flags));
}

/** Whether the text of a call may run the function: it names the file that defines it. */
const seesFunction = ({ path, text = "" }: CallScanFile, { callee }: FlaggedCall): boolean =>
  callee.kind !== "function" ||
  callee.paths.has(path) ||
  [...callee.paths].some((one) => text.includes(lastSegment(one)));

/**
 * The owners of the renamed generators that one command gives old flags, with those flags that no
 * step at the command answers for.
 */
function commandCalls(file: CallScanFile, command: ScannedCommand, callees: Callees) {
  const { covers, names, targets } = callees;
  const isLeft = (word: string): boolean =>
    !command.lines.some((line) => covers(file.path, line, { kind: "flag", word }));
  const calls = names
    .callsIn(command, (call) => isUnanswered(file.path, command, call) && seesFunction(file, call))
    .map(({ callee, flags }): [string, readonly string[]] => [callee.owner, flags]);
  return [...calls, ...targetCalls(command, targets)]
    .map(([owner, flags]): [string, readonly string[]] => [owner, flags.filter(isLeft)])
    .filter(([, flags]) => flags.length > 0);
}

/** What the plan renamed and texts may call, and the lines its steps cover. */
interface Callees {
  readonly covers: CoversLine;
  readonly names: CalledNames;
  readonly targets: ReadonlyMap<string, Target>;
}

/**
 * The steps by the file that gets them. A call may be read twice, as a line and as a list that a
 * program writes over several: two readings that share a line are one step, at the first place.
 */
class CallSteps {
  readonly found = new Map<string, ManualStep[]>();
  /** The old flags of the step that each line of an owner's calls has. */
  private readonly flags = new Map<string, string[]>();

  add(owner: string, path: string, { lines }: ScannedCommand, given: readonly string[]): void {
    const keys = lines.map((line) => `${owner}${KEY_SEPARATOR}${path}:${line}`);
    const known = keys.map((key) => this.flags.get(key)).find((one) => one !== undefined);
    const flags = known ?? [];
    for (const flag of given.filter((one) => !flags.includes(one))) {
      flags.push(flag);
    }
    for (const key of keys) {
      this.flags.set(key, flags);
    }
    if (known === undefined) {
      const location = `${path}:${lines[0]}`;
      pushTo(this.found, owner, { kind: "caller-arguments", location, flags });
    }
  }
}

/** A cheap test that a text may pass an old flag, before its lines are read. */
const mayPassOldFlag = (text: string): boolean =>
  [...FLAG_RENAMES.keys()].some((flag) => text.includes(flag));

/**
 * The `caller-arguments` steps of the calls with old flags of what the plan renamed that no step
 * covers, by the file that gets them (above).
 */
export function callFlagSteps(
  files: readonly CallScanFile[],
  covers: CoversLine,
  { callees: reached, hosts, texts }: ReachedCallees,
): ReadonlyMap<string, readonly ManualStep[]> {
  const callers = files.filter(({ text }) => text !== undefined && mayPassOldFlag(text));
  const targets = new Map<string, Target>();
  for (const file of callers.length === 0 ? [] : files) {
    if (file.shellKind === "makefile") {
      readingFile(file.path, () => addTargets(targets, file));
    }
  }
  const tasks = callers.length === 0 ? [] : files.flatMap(taskCallees);
  const callees = { covers, names: new CalledNames([...reached, ...tasks]), targets };
  const steps = new CallSteps();
  for (const file of callers) {
    readingFile(file.path, () => {
      const { path, text = "" } = file;
      const read = { text, source: texts.get(path) ?? text };
      for (const command of scannedCommands(path, read, hosts)) {
        for (const [owner, flags] of commandCalls(file, command, callees)) {
          steps.add(owner, file.path, command, flags);
        }
      }
    });
  }
  return steps.found;
}
