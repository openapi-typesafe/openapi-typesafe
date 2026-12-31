import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { scriptRegions } from "../../src/adapters/typescript-parser/script-regions.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { planCalledMakefiles } from "../../src/application/called-makefiles.js";
import { type FileLink, filesLinkedToOldNames } from "../../src/application/linked-files.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { withoutDollarEscapes } from "../../src/domain/compose-dollar-escapes.js";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { isGroupOrderFree } from "../../src/domain/make-include-order.js";
import { readMakeLines } from "../../src/domain/make-lines.js";
import { makefileMigrator, migrateMakefile } from "../../src/domain/makefile-migration.js";
import { migrateCommandLines } from "../../src/domain/script-migration.js";
import { hideUrlSecrets } from "../../src/domain/url-secrets.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";
import { ALIAS_GROWTH_CASES } from "./alias-growth-cases.js";
import { CALL_FLAG_GROWTH_CASES } from "./call-flag-growth-cases.js";
import { CALL_GRAPH_GROWTH_CASES } from "./call-graph-growth-cases.js";
import { CHAIN_GROWTH_CASES } from "./chain-growth-cases.js";
import { DATA_GROWTH_CASES } from "./data-growth-cases.js";
import { DEEP_CHAIN_GROWTH_CASES } from "./deep-chain-growth-cases.js";
import { FILE_SYSTEM_GROWTH_CASES } from "./file-system-growth-cases.js";
import { GRAPH_GROWTH_CASES } from "./graph-growth-cases.js";
import { HOST_GROWTH_CASES } from "./host-growth-cases.js";
import { JOB_SHELL_GROWTH_CASES } from "./job-shell-growth-cases.js";
import { JUST_GROWTH_CASES } from "./just-growth-cases.js";
import { MAKE_INCLUDE_GROWTH_CASES } from "./make-include-growth-cases.js";
import { OPENER_GROWTH_CASES } from "./opener-growth-cases.js";
import { PASTE_GROWTH_CASES } from "./paste-growth-cases.js";
import { READER_GROWTH_CASES } from "./reader-growth-cases.js";
import { ROUND21_GROWTH_CASES } from "./round21-growth-cases.js";
import { ROUND22_GROWTH_CASES } from "./round22-growth-cases.js";
import { ROUND23_GROWTH_CASES } from "./round23-growth-cases.js";
import { ROUND24_GROWTH_CASES } from "./round24-growth-cases.js";
import { ROUND25_GROWTH_CASES } from "./round25-growth-cases.js";
import { SOURCE_GROWTH_CASES } from "./source-growth-cases.js";
import { STEP_RUN_GROWTH_CASES } from "./step-run-growth-cases.js";
import {
  farClosedScriptAttributes,
  mixedMakefileLines,
  openScriptAttributes,
  quotedJustfileLines,
  quotedMakefileLines,
  wordsAfterUnmatchedParentheses,
} from "./step-word-growth-cases.js";

/**
 * Inputs whose work must grow linearly with their size, each run through the real entry point.
 * work-growth.test.ts runs each at a base size, twice it and 4 times it in a child process
 * and counts the work there (work-counts.ts). Earlier versions copied the values at every
 * assignment and read the whole text again at every include: both passed fixed-size timing
 * tests and then ran out of memory on real files 10 times larger.
 */

/** The number of included files of the smaller size of the placing case. */
export const SMALL_INCLUDES = 125;

const lines = (...parts: readonly string[]): string => `${parts.join("\n")}\n`;

/** The text `$(name)` of a make reference. */
const use = (name: string): string => ["$(", name, ")"].join("");

const numbered = <T>(count: number, line: (index: number) => T): T[] =>
  Array.from({ length: count }, (_, index) => line(index));

/** A recipe that runs the generator, so the Makefile and the files it includes are read. */
const RECIPE_OF_GENERATOR = lines("GEN := npx openapi-typescript", "gen:", "\t$(GEN) a.yaml -it");
const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });

/** The manual steps of a dry run over a project. */
async function stepsOf(project: Readonly<Record<string, string>>): Promise<number> {
  const migration = await migrateProject(
    {
      files: new InMemoryProjectFiles({ "package.json": MANIFEST, ...project }),
      rewriter: new StubCallbackRewriter(),
      scanner: new QuotedStringScanner(),
      readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
      logger: new RecordingLogger(),
    },
    { version: "1.0.0", isWrite: false },
  );
  return migration.files.reduce((count, report) => count + report.manualSteps.length, 0);
}

/** A project whose Makefile names no old package: nothing to change and no step. */
function migrateQuietProject(size: number): Promise<number> {
  const text = lines(
    "-include .env",
    "DC := docker compose",
    ...numbered(size, (index) => `B${index} = x`),
    "sh:",
    `\t${use("DC")} exec -it app sh`,
  );
  return stepsOf({ Makefile: text });
}

/** A Makefile that runs the generator after many assignments: every value is read. */
function migrateGeneratorMakefile(size: number): number {
  const text = lines(
    "GEN := npx openapi-typescript",
    ...numbered(size, (index) => `V${index} := x`),
    "gen:",
    `\t${use("GEN")} a.yaml -it`,
  );
  return migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).manualSteps.length;
}

/** Many `+=` to one variable: its value is joined once, not again at each append. */
function appendToOneVariable(size: number): number {
  const text = lines(
    "GEN = npx openapi-typescript",
    ...numbered(size, (index) => `GEN += --x${index}`),
    "gen:",
    `\t${use("GEN")} a.yaml -it`,
  );
  return migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).manualSteps.length;
}

/** A Makefile that sets one variable many times: each value is found in a growing history. */
function migrateOneVariable(size: number): number {
  const text = lines(
    ...numbered(size, (index) => `GEN := npx openapi-typescript a${index}.yaml`),
    "gen:",
    `\t${use("GEN")} -it`,
  );
  return migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).manualSteps.length;
}

/**
 * A Makefile that reads one variable after each of its many assignments: each read finds the
 * value of its place in the variable's history, which a scan from the start makes square.
 */
function readOneVariableAtEachAssignment(size: number): number {
  const text = lines(
    ...numbered(
      size,
      (index) => `GEN := npx openapi-typescript a${index}.yaml\nB${index} := ${use("GEN")}`,
    ),
    "gen:",
    `\t${use("GEN")} -it`,
  );
  return migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).manualSteps.length;
}

/**
 * Calls nested in each other around a generator (`$(if a,$(if a,…))`). Each level once read its
 * body again from a copy, a square sum of the body lengths: 4000 levels took 2 s.
 */
function migrateNestedCalls(size: number): number {
  const open = ["$", "(if a,"].join("");
  const text = `X := ${open.repeat(size)}npx openapi-typescript a.yaml${")".repeat(size)}\n`;
  return migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).manualSteps.length;
}

/**
 * Calls nested in each other with a word after each (`$(call f,$(call f,… x.ts) x.ts)`), in a
 * value or in a recipe (round 29): each `$(call …)` read the fields of the calls nested in its
 * arguments again. The same nest of `$(if`, `$(or`, `$(and` or `$(foreach` still gives each level
 * a word of the whole nest's text (short-holes.ts fills the holes back): a known limit (ADR-048).
 */
const nestedCallsBeforeWords =
  (open: string, place: "value" | "recipe") =>
  (size: number): number => {
    const nest = `${open.repeat(size)}npx openapi-typescript a.yaml${" x.ts)".repeat(size)}`;
    const text = place === "value" ? `X := ${nest}\n` : `gen:\n\t${nest} -it\n`;
    return migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).manualSteps.length;
  };

/** Command substitutions nested in a script with a word after each (`echo $(echo $(… x.ts)`). */
function migrateNestedSubstitutions(size: number): number {
  const nest = `${"echo $(".repeat(size)}npx openapi-typescript a.yaml${" x.ts)".repeat(size)}`;
  return migrateCommandLines(`${nest}\n`, "gen.sh").manualSteps.length;
}

/**
 * Eval calls nested far past the depth the tool reads, around a generator: the text past it is
 * read in pieces (make-eval-pieces.ts), each character once, not once per level.
 */
function migrateDeepEvals(size: number): number {
  const open = ["$", "(eval "].join("");
  const text = `${open.repeat(size)}gen: ; npx openapi-typescript a.yaml${")".repeat(size)}\n`;
  return migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).manualSteps.length;
}

/**
 * A chain of variables, each the value of the next (`V0 = $(V1)` …), run by a recipe. Each value
 * asked for the assignment that holds it with a search over all of them: 8000 took 8.7 s.
 */
function migrateVariableChain(size: number): number {
  const reference = (index: number): string => ["$", "(", `V${index}`, ")"].join("");
  const values = numbered(size, (index) => `V${index} = ${reference(index + 1)}\n`).join("");
  const text = `${values}V${size} = npx openapi-typescript\ngen:\n\t${reference(0)} a.yaml\n`;
  return migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).manualSteps.length;
}

/** A Makefile without comments: a search for `#` to the end of the text at each line. */
function readLinesWithoutComments(size: number): number {
  const text = numbered(size, (index) => `B${index} = x\n`).join("");
  return readMakeLines(text).assignments.length - size;
}

/** Includes after an eval call, each in a folder named by a variable. */
async function planEvalIncludes(size: number): Promise<number> {
  const files = Object.fromEntries(
    numbered(size, (index) => [`mk/a${index}.mk`, "X := 1\n"] as const),
  );
  const text = lines(
    "D := mk",
    "$(eval E := 1)",
    ...numbered(size, (index) => `include ${use("D")}/a${index}.mk`),
  );
  const called = await planCalledMakefiles(
    ["Makefile", ...Object.keys(files)],
    new InMemoryProjectFiles({ Makefile: text, ...files }),
  );
  return called.unreadIncludes.size;
}

/**
 * The migration of each of many small included files, each placed in its own read of the
 * Makefile, so the joined sources of the plan place the findings.
 */
async function migrateSmallIncludes(size: number) {
  const body = (file: number) => lines(...numbered(10, (index) => `L${file}_${index} := 1`));
  const files = Object.fromEntries(
    numbered(size, (index) => [`mk/a${index}.mk`, body(index)] as const),
  );
  const text = lines(...numbered(size, (index) => `include mk/a${index}.mk`), RECIPE_OF_GENERATOR);
  const project = { Makefile: text, ...files };
  const projectFiles = new InMemoryProjectFiles(project);
  const plan = await planCalledMakefiles(Object.keys(project), projectFiles);
  const migrator = makefileMigrator(plan);
  return Object.entries(files).reduce(
    (count, [path, file]) => count + migrator.migrate(file, path).manualSteps.length,
    0,
  );
}

/**
 * A Makefile whose generator commands sit between its includes: its own text is in as many
 * parts as it has includes, and each command is placed in its part.
 */
async function placeCommandsBetweenIncludes(size: number) {
  const files = Object.fromEntries(numbered(size, (index) => [`mk/a${index}.mk`, "X := 1\n"]));
  const text = lines(
    ...numbered(size, (index) => [
      `include mk/a${index}.mk`,
      `t${index}:`,
      `\tnpx openapi-typescript a${index}.yaml -it`,
    ]).flat(),
  );
  const project = { Makefile: text, ...files };
  const called = await planCalledMakefiles(Object.keys(project), new InMemoryProjectFiles(project));
  return makefileMigrator(called).migrate(text, "Makefile").changes.length - 2 * size;
}

/** A generator Makefile that includes many files of many lines each. */
function migrateManyIncludes(size: number): Promise<number> {
  const body = (file: number) => lines(...numbered(200, (index) => `L${file}_${index} := 1`));
  const files = Object.fromEntries(
    numbered(size, (index) => [`mk/a${index}.mk`, body(index)] as const),
  );
  const text = lines(
    "D := mk",
    ...numbered(size, (index) => `include ${use("D")}/a${index}.mk`),
    "GEN := npx openapi-typescript",
    "gen:",
    `\t${use("GEN")} a.yaml -it`,
  );
  return stepsOf({ Makefile: text, ...files });
}

/** The groups of files that the links join, all of the same text, which names no old package. */
function linkFiles(links: readonly FileLink[]): Promise<unknown> {
  const files = Object.fromEntries(links.flat().map((path) => [path, "x"] as const));
  return filesLinkedToOldNames(links, new InMemoryProjectFiles(files), new Set());
}

/** Many Makefiles that each include one shared file: each joins the group that grows. */
const linkSharedInclude = (size: number): Promise<unknown> =>
  linkFiles(numbered(size, (index): FileLink => [`m${index}/Makefile`, "common.mk"]));

/** One Makefile whose included files each include one shared file: the group links itself. */
const linkIncludesOfShared = (size: number): Promise<unknown> =>
  linkFiles(
    numbered(size, (index): FileLink[] => [
      ["Makefile", `f${index}.mk`],
      [`f${index}.mk`, "common.mk"],
    ]).flat(),
  );
/** The include chain of the planning case: each include names its folder by a variable. */
async function planIncludeChain(count: number): Promise<number> {
  const includes = numbered(count, (index) => `include ${use("D")}/f${index}.mk`);
  const project: Record<string, string> = { Makefile: lines("D := mk", ...includes) };
  for (let index = 0; index < count; index++) {
    project[`mk/f${index}.mk`] = lines(`V${index} := ${index}`);
  }
  const called = await planCalledMakefiles(Object.keys(project), new InMemoryProjectFiles(project));
  return called.includedFiles.size - count;
}

/** A command script whose generator runs on the last of many lines. */
function migrateLongScript(size: number): number {
  const script = lines(...numbered(size, (index) => `openapi-typescript a${index}.yaml -it`));
  return migrateCommandLines(script, "gen.sh").changes.length - 2 * size;
}

/**
 * A script of many tests that keep the old name, each before a run in the same body (round 29):
 * each test once read every command and every rename of the text.
 */
function migrateGuardedRuns(size: number): number {
  const script = lines(
    ...numbered(size, (index) => `grep -q openapi-typescript d${index} && npx openapi-typescript`),
  );
  return migrateCommandLines(script, "gen.sh").manualSteps.length - size;
}

/**
 * A shell script that sets many names and reassigns one: whether each assignment says what its
 * variable's program is was once found by scanning all assignments before it (round 7).
 */
function migrateShellAssignments(size: number): number {
  const script = lines(
    ...numbered(size, (index) => `a${index}=x`),
    ...numbered(size, () => "b=$b"),
    'eval "$b"',
  );
  return migrateCommandLines(script, "gen.sh").changes.length;
}

/**
 * A shell script that sets one flag variable before each generator command that uses it: each
 * use once read the joined value of all the sets of the name, a text the size of the script.
 */
function migrateFlagVariableUses(size: number): number {
  const pair = ["F=--alphabetize", "npx openapi-typescript a.yaml $F -it"];
  const script = lines(...numbered(size, () => pair).flat());
  return migrateCommandLines(script, "gen.sh").changes.length - 2 * size;
}

/**
 * A shell script of many functions, each called once: one sets a flag variable of its own and a
 * global one and runs the generator, the next runs it with the global one, which only its call
 * gives. Each function is read once, and each use reads what reaches its call only.
 */
function migrateFunctionSets(size: number): number {
  const functions = (index: number) => [
    `set${index}() { local F=--alphabetize; G=-x; npx openapi-typescript a.yaml $F -it; }`,
    `set${index}`,
    `use${index}() { npx openapi-typescript b.yaml $G -it; }`,
    `use${index}`,
  ];
  const script = lines(...numbered(size, functions).flat());
  return migrateCommandLines(script, "gen.sh").changes.length - 4 * size;
}

/** A case: the size it runs at first, and the run at a size. */
export interface GrowthCase {
  readonly base: number;
  readonly run: (size: number) => unknown;
  /**
   * Whether its allocated bytes are many enough at the base size (more than 10 MB) that their
   * curvature over three sizes is checked too (work-growth.test.ts).
   */
  readonly isCurved?: boolean;
}

/** Width of the numbers in file names, so that they sort the same way in every locale. */
const NUMBER_WIDTH = 6;
const padded = (index: number): string => String(index).padStart(NUMBER_WIDTH, "0");

/**
 * A wildcard include of many files whose order depends on the locale: numbered files that all
 * read `BASE`, which the first sets, and one named file that touches another name. The files
 * that read `BASE` keep their order in every locale, so the include is read
 * (make-include-order.ts).
 */
function migrateWildcardFiles(size: number): Promise<number> {
  const numbered_ = numbered(size, (index) => [
    `mk/${padded(index)}.mk`,
    index === 0 ? lines("BASE := x") : lines(`V${index} := $(BASE)`),
  ]);
  const files = Object.fromEntries([...numbered_, ["mk/named.mk", lines("A := 1")]]);
  return stepsOf({ Makefile: lines("include mk/*.mk") + RECIPE_OF_GENERATOR, ...files });
}

/** A wildcard include of a few files with long names, which each wildcard step reads. */
function migrateLongWildcardNames(size: number): Promise<number> {
  const name = "n".repeat(size);
  const files = Object.fromEntries(
    numbered(LONG_NAME_FILES, (index) => [`mk/${name}${index}.mk`, lines(`V${index} := 1`)]),
  );
  return stepsOf({ Makefile: lines("include mk/*.mk") + RECIPE_OF_GENERATOR, ...files });
}

/** The files of the case of long names. */
const LONG_NAME_FILES = 10;

/**
 * One group of a wildcard's files, read directly: numbered files that all read `BASE`, which
 * the first sets. Each file is small, so the work of grouping them by name shows.
 */
function groupFilesByName(size: number): boolean {
  const files = numbered(size, (index) => ({
    path: `mk/${padded(index)}.mk`,
    text: index === 0 ? "BASE := x\n" : `V${index} := $(BASE)\n`,
  }));
  return isGroupOrderFree(files);
}

/**
 * One eval line of glued runs of `$` whose references nothing closes, which names the old
 * package, so the file is read: the search for the close of each once ran to the end of the
 * text (round 7, finding 2).
 */
const gluedEvalRuns = (size: number): Promise<number> =>
  stepsOf({
    Makefile: `define T\ngen:\n\tfoo ${"a$$$$$$$$(V ".repeat(size)}openapi-typescript\nendef\n$(eval $(T))\n`,
  });

/** Many eval calls before a generator recipe: the text around each call was once copied per call. */
const manyEvalCalls = (size: number): Promise<number> =>
  stepsOf({
    Makefile:
      numbered(size, (index) => `$(eval A${index} := ${index})\n`).join("") + RECIPE_OF_GENERATOR,
  });

/**
 * Many eval calls on one line: reading the text of each searched for the end of its line past
 * the call, to the end of the long line.
 */
const evalCallsOnOneLine = (size: number): Promise<number> =>
  stepsOf({
    Makefile: `${numbered(size, (index) => `$(eval A${index} := ${index})`).join(" ")}\n${RECIPE_OF_GENERATOR}`,
  });

/**
 * One eval call that makes many eval calls: each nested call is read and expanded inside the
 * outer one, whose text was once copied per call.
 */
const nestedEvalCalls = (size: number): Promise<number> =>
  stepsOf({
    Makefile: `$(eval ${numbered(size, (index) => `$$(eval A${index} := ${index})`).join(" ")})\n${RECIPE_OF_GENERATOR}`,
  });

const scanScripts = (markup: (size: number) => string) => (size: number) =>
  scriptRegions(markup(size), "App.vue").length;

/** The pieces of the smallest size of the case of each reader (reader-growth-cases.ts). */
const READER_BASE = 400;

/** Every case, by what it reads. */
/**
 * A recipe of many lines with a make reference each, then the generator: each line took the
 * holes of the whole recipe to find its own (embedded-findings.ts `shellRuns`).
 */
function migrateHoleLines(size: number): number {
  const line = ["\techo $@ $", "(X)\n"].join("");
  const text = `gen:\n${line.repeat(size)}\tnpx openapi-typescript a.yaml\n`;
  return migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).manualSteps.length;
}

/**
 * One value run by many recipe lines: each line asked for the rule that holds it with a search
 * over all the lines of all rules (make-rules.ts `makeTargets`). With `value` of shell syntax
 * each line pastes it (pasted-values.ts), a text the size of make's expansion.
 */
function migrateValueUses(value: string): (size: number) => number {
  return (size) => {
    const line = ["\t$", "(GEN) a.yaml -it\n"].join("");
    const text = `GEN = ${value}\ngen:\n${line.repeat(size)}`;
    return migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).changes.length;
  };
}

export const GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "recipe lines with a make reference each": { base: 1000, run: migrateHoleLines },
  "recipe lines that run one value": {
    base: 1000,
    run: migrateValueUses("npx openapi-typescript"),
  },
  "recipe lines that paste one value": {
    base: 1000,
    run: migrateValueUses("cd . ; npx openapi-typescript"),
  },
  "assignments after a missing -include in a quiet project": {
    base: 1000,
    run: migrateQuietProject,
  },
  "assignments before a generator command": { base: 500, run: migrateGeneratorMakefile },
  "assignments to one variable": { base: 1000, run: migrateOneVariable, isCurved: true },
  "appends to one variable": { base: 500, run: appendToOneVariable },
  "reads of one variable after each of its assignments": {
    base: 1000,
    run: readOneVariableAtEachAssignment,
  },
  "lines without comments": { base: 10_000, run: readLinesWithoutComments },
  "make calls nested in each other": { base: 2000, run: migrateNestedCalls },
  "eval calls nested past the depth read": { base: 1000, run: migrateDeepEvals },
  "a chain of variables run by a recipe": { base: 500, run: migrateVariableChain },
  "includes after an eval call": { base: 125, run: planEvalIncludes },
  "includes of 200 lines each": { base: 5, run: migrateManyIncludes },
  // V8 counts fewer blocks per link at small sizes (7 at 2,000 links, 11 at 4,000, 13 at
  // 16,000), a step that looks like square growth from 2,000 to 8,000; from 4,000 on it is not.
  "Makefiles that include one shared file": { base: 4000, run: linkSharedInclude },
  "included files that include one shared file": { base: 4000, run: linkIncludesOfShared },
  "many small included files, placed": { base: SMALL_INCLUDES, run: migrateSmallIncludes },
  "generator commands between includes, placed": {
    base: 250,
    run: placeCommandsBetweenIncludes,
  },
  "a chain of includes by a variable": { base: 75, run: planIncludeChain },
  "a script whose every line runs the generator": { base: 2000, run: migrateLongScript },
  "a script of many tests that keep the old name before runs": {
    base: 1000,
    run: migrateGuardedRuns,
  },
  "call calls nested in a value, each before a word": {
    base: 1000,
    run: nestedCallsBeforeWords("$(call f,", "value"),
  },
  "call calls nested in a recipe, each before a word": {
    base: 1000,
    run: nestedCallsBeforeWords("$(call f,", "recipe"),
  },
  "command substitutions nested in a script, each before a word": {
    base: 1000,
    run: migrateNestedSubstitutions,
  },
  "uses of a flag variable after each of its sets": { base: 1000, run: migrateFlagVariableUses },
  "sets inside many functions": { base: 500, run: migrateFunctionSets },
  "a shell script of many assignments": { base: 2000, run: migrateShellAssignments },
  // A small base: a match that rebuilds its steps per entry is cubic, and at 250 files it ran
  // past the child's time limit under the profiler instead of failing the growth check.
  "files of a wildcard include whose order depends on the locale": {
    base: 64,
    run: migrateWildcardFiles,
  },
  "glued eval runs left open on one line": { base: 4000, run: gluedEvalRuns },
  "many eval calls before a generator recipe": { base: 1000, run: manyEvalCalls },
  "many eval calls on one line": { base: 1000, run: evalCallsOnOneLine },
  "many eval calls in one eval call": { base: 1000, run: nestedEvalCalls },
  "files of a wildcard include with long names": { base: 1000, run: migrateLongWildcardNames },
  "files of one wildcard group that read one name": { base: 2000, run: groupFilesByName },
  "quoted sh -c lines of a Makefile": { base: 500, run: quotedMakefileLines },
  "quoted sh -c lines of a justfile": { base: 500, run: quotedJustfileLines },
  "script attributes that never end on one line": { base: 2000, run: openScriptAttributes },
  "script attributes before one far )": { base: 2000, run: farClosedScriptAttributes },
  "lines with a glued name and a quoted sh -c line": { base: 250, run: mixedMakefileLines },
  "words after unmatched parentheses on one line": {
    base: 1000,
    run: wordsAfterUnmatchedParentheses,
  },
  "schemes without an authority end": {
    base: 5000,
    run: (size) => hideUrlSecrets("a://".repeat(size)).length,
  },
  "an authority with many @": {
    base: 5000,
    run: (size) => hideUrlSecrets(`https://${"u@".repeat(size)}host/x`).length,
  },
  "URLs in one word whose authorities do not parse": {
    base: 5000,
    run: (size) => hideUrlSecrets("a://b:c/".repeat(size)).length,
  },
  "URLs with a query and no user info": {
    base: 5000,
    run: (size) => hideUrlSecrets("a://b?c ".repeat(size)).length,
  },
  "script tags that are never closed": {
    base: 5000,
    run: scanScripts((size) => "<script>".repeat(size)),
  },
  "a closing tag followed by spaces": {
    base: 5000,
    run: scanScripts((size) => `<script></script${" ".repeat(size)}`),
  },
  "many closed script blocks": {
    base: 5000,
    run: scanScripts((size) => "<script>a</script>".repeat(size)),
  },
  ...Object.fromEntries(
    Object.entries(READER_GROWTH_CASES).map(([name, run]) => [
      `adversarial text in ${name}`,
      { base: READER_BASE, run },
    ]),
  ),
  ...OPENER_GROWTH_CASES,
  ...PASTE_GROWTH_CASES,
  ...DATA_GROWTH_CASES,
  ...FILE_SYSTEM_GROWTH_CASES,
  ...ALIAS_GROWTH_CASES,
  ...MAKE_INCLUDE_GROWTH_CASES,
  ...SOURCE_GROWTH_CASES,
  ...CHAIN_GROWTH_CASES,
  ...JOB_SHELL_GROWTH_CASES,
  ...STEP_RUN_GROWTH_CASES,
  ...GRAPH_GROWTH_CASES,
  ...DEEP_CHAIN_GROWTH_CASES,
  ...ROUND21_GROWTH_CASES,
  ...ROUND22_GROWTH_CASES,
  ...ROUND23_GROWTH_CASES,
  ...ROUND24_GROWTH_CASES,
  ...ROUND25_GROWTH_CASES,
  ...CALL_GRAPH_GROWTH_CASES,
  ...JUST_GROWTH_CASES,
  ...CALL_FLAG_GROWTH_CASES,
  ...HOST_GROWTH_CASES,
  "Compose escapes without a closing brace": {
    base: 50_000,
    run: (size) => withoutDollarEscapes("$${".repeat(size)).length,
  },
};
