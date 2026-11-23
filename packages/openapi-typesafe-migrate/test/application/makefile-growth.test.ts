import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { planCalledMakefiles } from "../../src/application/called-makefiles.js";
import { type FileLink, filesLinkedToOldNames } from "../../src/application/linked-files.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { readMakeLines } from "../../src/domain/make-lines.js";
import { makefileMigrator, migrateMakefile } from "../../src/domain/makefile-migration.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

/**
 * How much longer a Makefile 16 times larger may take. Linear work gives 16 and the square of
 * the size gives 256; the room above 16 is for timer noise on a busy machine. Earlier rounds
 * copied the values at every assignment and read the whole text again at every include: both
 * passed fixed-size timing tests and then ran out of memory on real files 10 times larger.
 */
const GROWTH_LIMIT = 100;
const SIZE_FACTORS = [1, 4, 16] as const;
/**
 * Each size is timed this many times and the fastest run is kept: a busy machine only makes a
 * run slower, so the fastest one is the closest to the work itself.
 */
const RUNS = 5;
const TEST_TIMEOUT_MS = 120_000;
/** The number of included files of the smallest size of the placing case. */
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
  return migrateMakefile(text, "Makefile").manualSteps.length;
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
 * Makefile. The plan is made before the timing, and the joined Makefile is read once, so the
 * fastest run times the placing alone.
 */
async function prepareSmallIncludes(size: number): Promise<() => number> {
  const body = (file: number) => lines(...numbered(10, (index) => `L${file}_${index} := 1`));
  const files = Object.fromEntries(
    numbered(size, (index) => [`mk/a${index}.mk`, body(index)] as const),
  );
  const text = lines(...numbered(size, (index) => `include mk/a${index}.mk`), RECIPE_OF_GENERATOR);
  const project = { Makefile: text, ...files };
  const called = await planCalledMakefiles(Object.keys(project), new InMemoryProjectFiles(project));
  const migrator = makefileMigrator(called);
  return () =>
    Object.entries(files).reduce(
      (count, [path, file]) => count + migrator.migrate(file, path).manualSteps.length,
      0,
    );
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

async function fastestMilliseconds(run: () => unknown): Promise<number> {
  const times: number[] = [];
  for (let attempt = 0; attempt < RUNS; attempt++) {
    const start = performance.now();
    await run();
    times.push(performance.now() - start);
  }
  return Math.min(...times);
}

/** The groups of files that the links join, all of the same text, which names no old package. */
function linkFiles(links: readonly FileLink[]): Promise<unknown> {
  const files = Object.fromEntries(links.flat().map((path) => [path, "x"] as const));
  return filesLinkedToOldNames(links, new InMemoryProjectFiles(files));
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

/** How much longer the run prepared for the largest size took than the smallest one's. */
async function preparedGrowthOf(
  prepare: (size: number) => Promise<() => unknown>,
  base: number,
): Promise<number> {
  const times: number[] = [];
  for (const factor of SIZE_FACTORS) {
    times.push(await fastestMilliseconds(await prepare(base * factor)));
  }
  return (times.at(-1) ?? 0) / Math.max(times[0] ?? 0, 1);
}

/** How much longer the largest size took than the smallest one. */
async function growthOf(read: (size: number) => unknown, base: number): Promise<number> {
  await read(base);
  return preparedGrowthOf((size) => Promise.resolve(() => read(size)), base);
}

describe("Makefile reading grows linearly with the file", () => {
  it.each([
    ["assignments after a missing -include in a quiet project", migrateQuietProject, 1000],
    ["assignments before a generator command", migrateGeneratorMakefile, 500],
    ["lines without comments", readLinesWithoutComments, 10_000],
    ["includes after an eval call", planEvalIncludes, 125],
    ["includes of 200 lines each", migrateManyIncludes, 5],
    ["Makefiles that include one shared file", linkSharedInclude, 500],
    ["included files that include one shared file", linkIncludesOfShared, 500],
  ])(
    "reading %s takes at most linear time at 1, 4 and 16 times the size",
    async (_, read, base) => {
      const growth = await growthOf(read, base);

      expect(growth).toBeLessThan(GROWTH_LIMIT);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "placing many small included files takes at most linear time at 1, 4 and 16 times the size",
    async () => {
      const growth = await preparedGrowthOf(prepareSmallIncludes, SMALL_INCLUDES);

      expect(growth).toBeLessThan(GROWTH_LIMIT);
    },
    TEST_TIMEOUT_MS,
  );

  it.each([
    ["quiet project", () => migrateQuietProject(1000), 0],
    ["generator Makefile", () => migrateGeneratorMakefile(500), 0],
    ["Makefile without comments", () => readLinesWithoutComments(10_000), 0],
    ["eval includes", () => planEvalIncludes(125), 0],
    ["many includes", () => migrateManyIncludes(5), 0],
    ["small includes", async () => (await prepareSmallIncludes(SMALL_INCLUDES))(), 0],
  ])("the %s of the growth test gives no step or unread include", async (_, read, expected) => {
    expect(await read()).toBe(expected);
  });
});
