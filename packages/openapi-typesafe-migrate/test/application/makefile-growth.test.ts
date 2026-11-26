import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { planCalledMakefiles } from "../../src/application/called-makefiles.js";
import { type FileLink, filesLinkedToOldNames } from "../../src/application/linked-files.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { readMakeLines } from "../../src/domain/make-lines.js";
import { makefileMigrator, migrateMakefile } from "../../src/domain/makefile-migration.js";
import { NO_WORK_METER, type WorkMeter } from "../../src/domain/work-meter.js";
import { LINEAR_GROWTH_LIMIT, stepGrowth } from "../fakes/counting-work-meter.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

/**
 * Each case counts the steps of reading a Makefile (work-meter.ts: characters scanned, history
 * and search steps, links) at N and 4N, and the steps may grow about 4 times, not 16. Earlier
 * rounds copied the values at every assignment and read the whole text again at every include:
 * both passed fixed-size timing tests and then ran out of memory on real files 10 times larger.
 * Steps, unlike times, do not change on a busy machine.
 */
const TEST_TIMEOUT_MS = 60_000;
/** The number of included files of the smaller size of the placing case. */
const SMALL_INCLUDES = 125;

const lines = (...parts: readonly string[]): string => `${parts.join("\n")}\n`;

/** The text `$(name)` of a make reference. */
const use = (name: string): string => ["$(", name, ")"].join("");

const numbered = <T>(count: number, line: (index: number) => T): T[] =>
  Array.from({ length: count }, (_, index) => line(index));

/** A recipe that runs the generator, so the Makefile and the files it includes are read. */
const RECIPE_OF_GENERATOR = lines("GEN := npx openapi-typescript", "gen:", "\t$(GEN) a.yaml -it");
const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });

/** The manual steps of a dry run over a project. */
async function stepsOf(
  project: Readonly<Record<string, string>>,
  meter: WorkMeter = NO_WORK_METER,
): Promise<number> {
  const migration = await migrateProject(
    {
      files: new InMemoryProjectFiles({ "package.json": MANIFEST, ...project }),
      rewriter: new StubCallbackRewriter(),
      scanner: new QuotedStringScanner(),
      readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
      logger: new RecordingLogger(),
      meter,
    },
    { version: "1.0.0", isWrite: false },
  );
  return migration.files.reduce((count, report) => count + report.manualSteps.length, 0);
}

/** A project whose Makefile names no old package: nothing to change and no step. */
function migrateQuietProject(size: number, meter: WorkMeter = NO_WORK_METER): Promise<number> {
  const text = lines(
    "-include .env",
    "DC := docker compose",
    ...numbered(size, (index) => `B${index} = x`),
    "sh:",
    `\t${use("DC")} exec -it app sh`,
  );
  return stepsOf({ Makefile: text }, meter);
}

/** A Makefile that runs the generator after many assignments: every value is read. */
function migrateGeneratorMakefile(size: number, meter: WorkMeter = NO_WORK_METER): number {
  const text = lines(
    "GEN := npx openapi-typescript",
    ...numbered(size, (index) => `V${index} := x`),
    "gen:",
    `\t${use("GEN")} a.yaml -it`,
  );
  return migrateMakefile(text, "Makefile", { ...NO_CALLED_MAKEFILES, meter }).manualSteps.length;
}

/** A Makefile that sets one variable many times: each value is found in a growing history. */
function migrateOneVariable(size: number, meter: WorkMeter = NO_WORK_METER): number {
  const text = lines(
    ...numbered(size, (index) => `GEN := npx openapi-typescript a${index}.yaml`),
    "gen:",
    `\t${use("GEN")} -it`,
  );
  return migrateMakefile(text, "Makefile", { ...NO_CALLED_MAKEFILES, meter }).manualSteps.length;
}

/** A Makefile without comments: a search for `#` to the end of the text at each line. */
function readLinesWithoutComments(size: number, meter: WorkMeter = NO_WORK_METER): number {
  const text = numbered(size, (index) => `B${index} = x\n`).join("");
  return readMakeLines(text, { meter }).assignments.length - size;
}

/** Includes after an eval call, each in a folder named by a variable. */
async function planEvalIncludes(size: number, meter: WorkMeter = NO_WORK_METER): Promise<number> {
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
    meter,
  );
  return called.unreadIncludes.size;
}

/**
 * The migration of each of many small included files, each placed in its own read of the
 * Makefile. The meter counts the plan, whose joined sources place the findings, and the
 * migration.
 */
async function migrateSmallIncludes(size: number, meter: WorkMeter = NO_WORK_METER) {
  const body = (file: number) => lines(...numbered(10, (index) => `L${file}_${index} := 1`));
  const files = Object.fromEntries(
    numbered(size, (index) => [`mk/a${index}.mk`, body(index)] as const),
  );
  const text = lines(...numbered(size, (index) => `include mk/a${index}.mk`), RECIPE_OF_GENERATOR);
  const project = { Makefile: text, ...files };
  const projectFiles = new InMemoryProjectFiles(project);
  const plan = await planCalledMakefiles(Object.keys(project), projectFiles, meter);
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
async function placeCommandsBetweenIncludes(size: number, meter: WorkMeter = NO_WORK_METER) {
  const files = Object.fromEntries(numbered(size, (index) => [`mk/a${index}.mk`, "X := 1\n"]));
  const text = lines(
    ...numbered(size, (index) => [
      `include mk/a${index}.mk`,
      `t${index}:`,
      `\tnpx openapi-typescript a${index}.yaml -it`,
    ]).flat(),
  );
  const project = { Makefile: text, ...files };
  const called = await planCalledMakefiles(
    Object.keys(project),
    new InMemoryProjectFiles(project),
    meter,
  );
  return makefileMigrator(called).migrate(text, "Makefile").changes.length - 2 * size;
}

/** A generator Makefile that includes many files of many lines each. */
function migrateManyIncludes(size: number, meter: WorkMeter = NO_WORK_METER): Promise<number> {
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
  return stepsOf({ Makefile: text, ...files }, meter);
}

/** The groups of files that the links join, all of the same text, which names no old package. */
function linkFiles(links: readonly FileLink[], meter: WorkMeter = NO_WORK_METER): Promise<unknown> {
  const files = Object.fromEntries(links.flat().map((path) => [path, "x"] as const));
  return filesLinkedToOldNames(links, new InMemoryProjectFiles(files), new Set(), meter);
}

/** Many Makefiles that each include one shared file: each joins the group that grows. */
const linkSharedInclude = (size: number, meter: WorkMeter = NO_WORK_METER): Promise<unknown> =>
  linkFiles(
    numbered(size, (index): FileLink => [`m${index}/Makefile`, "common.mk"]),
    meter,
  );

/** One Makefile whose included files each include one shared file: the group links itself. */
const linkIncludesOfShared = (size: number, meter: WorkMeter = NO_WORK_METER): Promise<unknown> =>
  linkFiles(
    numbered(size, (index): FileLink[] => [
      ["Makefile", `f${index}.mk`],
      [`f${index}.mk`, "common.mk"],
    ]).flat(),
    meter,
  );

describe("Makefile reading grows linearly with the file", () => {
  it.each([
    ["assignments after a missing -include in a quiet project", migrateQuietProject, 1000],
    ["assignments before a generator command", migrateGeneratorMakefile, 500],
    ["assignments to one variable", migrateOneVariable, 500],
    ["lines without comments", readLinesWithoutComments, 10_000],
    ["includes after an eval call", planEvalIncludes, 125],
    ["includes of 200 lines each", migrateManyIncludes, 5],
    ["Makefiles that include one shared file", linkSharedInclude, 500],
    ["included files that include one shared file", linkIncludesOfShared, 500],
    ["many small included files, placed", migrateSmallIncludes, SMALL_INCLUDES],
    ["generator commands between includes, placed", placeCommandsBetweenIncludes, 250],
  ])(
    "reading %s takes steps that grow linearly from N to 4N",
    async (_, read, base) => {
      const { small, growth } = await stepGrowth((size, meter) => read(size, meter), base);

      expect(small).toBeGreaterThanOrEqual(base);
      expect(growth).toBeLessThan(LINEAR_GROWTH_LIMIT);
    },
    TEST_TIMEOUT_MS,
  );

  it.each([
    ["quiet project", () => migrateQuietProject(1000), 0],
    ["generator Makefile", () => migrateGeneratorMakefile(500), 0],
    ["Makefile without comments", () => readLinesWithoutComments(10_000), 0],
    ["eval includes", () => planEvalIncludes(125), 0],
    ["many includes", () => migrateManyIncludes(5), 0],
    ["small includes", () => migrateSmallIncludes(SMALL_INCLUDES), 0],
    ["commands between includes", () => placeCommandsBetweenIncludes(250), 0],
  ])("the %s of the growth test gives no step or unread include", async (_, read, expected) => {
    expect(await read()).toBe(expected);
  });
});
