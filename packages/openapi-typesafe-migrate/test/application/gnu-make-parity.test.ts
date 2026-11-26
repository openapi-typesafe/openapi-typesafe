import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";
import { seededRandom } from "../support/seeded-random.js";

/**
 * The tool reads a Makefile the way GNU make does. Earlier versions copied make's rules for
 * directive words, continuations and includes from memory and got forms wrong (`-include\`
 * then a new line, `override\vX`). Here GNU make itself runs `make -n` on seeded Makefiles that
 * mix those forms, and the tool must rename the generator's flag exactly where make runs the
 * generator, and change nothing where make runs another program. Without GNU make 4 or later
 * (macOS ships 3.81, Windows has none) the test is skipped and prints why; `GNU_MAKE` names
 * another binary. CI runs it on Ubuntu, whose make is GNU make 4.
 */
const SEED = 4;
const MAKEFILE_COUNT = 160;
const MAX_FORMS = 4;
const MAKE_TIMEOUT_MS = 5000;
const GNU_MAKE_4_RE = /^GNU Make [4-9]/;
const NO_RULE_ERROR = "No rule to make target";

const GENERATOR = "npx openapi-typescript";
const BOM = "\uFEFF";
/**
 * The generator as an ignored file sets it: through a variable, as a file that names an old
 * package itself is not read for values (ignored-sources.ts).
 */
const PACKAGE_VARIABLE = "OPENAPI_PKG := openapi-typescript";
const IGNORED_GENERATOR = "npx $(OPENAPI_PKG)";
const OTHER = "docker compose run app";
const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
const RECIPE = "gen:\n\t$(GEN) a.yaml -it\n";
const MIGRATED_RECIPE = "\t$(GEN) a.yaml --immutable\n";

/** The files that some forms include, which set the variable. */
const INCLUDED: Readonly<Record<string, string>> = {
  "mk/generator.mk": `GEN := ${GENERATOR}\n`,
  "mk/other.mk": `GEN := ${OTHER}\n`,
  // Make drops a UTF-8 byte order mark at the start of each file it reads.
  "mk/bom-generator.mk": `${BOM}GEN := ${GENERATOR}\n`,
  "mk/bom-other.mk": `${BOM}GEN := ${OTHER}\n`,
};
const includedFile = (value: string): string =>
  value === GENERATOR ? "mk/generator.mk" : "mk/other.mk";
const markedFile = (value: string): string =>
  value === GENERATOR ? "mk/bom-generator.mk" : "mk/bom-other.mk";
/** Files on disk that the project does not list, as `.gitignore` leaves an `.env` out. */
const UNLISTED: Readonly<Record<string, string>> = {
  ".env.generator": `GEN := ${IGNORED_GENERATOR}\n`,
  ".env.other": `GEN := ${OTHER}\n`,
  "lib/g-local.mk": `GEN := ${IGNORED_GENERATOR}\n`,
  "lib/o-local.mk": `GEN := ${OTHER}\n`,
  ".env.bom-generator": `${BOM}GEN := ${IGNORED_GENERATOR}\n`,
  ".env.bom-other": `${BOM}GEN := ${OTHER}\n`,
};
const unlistedFile = (value: string): string =>
  value === GENERATOR ? ".env.generator" : ".env.other";
/** A pattern that only an ignored file matches. */
const unlistedPattern = (value: string): string =>
  value === GENERATOR ? "lib/g*.mk" : "lib/[o]-*.mk";

/**
 * Forms that set `GEN` to a value, or leave it as it is, as make reads them. The tool does not
 * evaluate conditions, so each branch of a conditional sets the same value; and `?=` is left
 * out, as the environment may set the variable, which the tool reports by design.
 */
const FORMS: readonly ((value: string) => string)[] = [
  (value) => `GEN := ${value}`,
  (value) => `GEN = ${value}`,
  (value) => `override\\\nGEN := ${value}`,
  (value) => `export\\\n  GEN = ${value}`,
  (value) => `override\vGEN := ${value}`,
  (value) => `define\\\nGEN\n${value}\nendef`,
  (value) => `define\vGEN\n${value}\nendef`,
  (value) => `ifeq\\\n($(CI),1)\nGEN := ${value}\nelse\nGEN := ${value}\nendif`,
  (value) =>
    `ifdef CI\nGEN := ${value}\nelse\\\n  ifeq (a,b)\nGEN := ${value}\nelse\nGEN := ${value}\nendif`,
  (value) => `ifndef\vCI\nGEN := ${value}\nelse\nGEN := ${value}\nendif`,
  () => "undefine\\\nGEN",
  () => "-include\\\n.env",
  () => "-include .env",
  (value) => `-include\\\n${includedFile(value)}`,
  (value) => `include\v${includedFile(value)}`,
  () => "include .env",
  () => "-include $(wildcard .env)",
  () => "ifneq (,$(wildcard ./.env))\n  include .env\n  export\nendif",
  (value) => `-include ${unlistedFile(value)}`,
  (value) => `include ${unlistedFile(value)}`,
  (value) => `-include $(wildcard ${unlistedFile(value)})`,
  (value) => `sinclude $(wildcard ./${unlistedFile(value)})`,
  (value) => `-include $(wildcard ${unlistedPattern(value)})`,
  (value) => `include ${unlistedPattern(value)}`,
  (value) => `include ${markedFile(value)}`,
  (value) => `-include .env.bom-${value === GENERATOR ? "generator" : "other"}`,
  (value) => `-include\\\n${unlistedPattern(value)} $(wildcard ${includedFile(value)})`,
];

const pick = <T>(values: readonly T[], random: () => number): T =>
  values[Math.floor(random() * values.length)] as T;

/** Seeded Makefiles that set `GEN` in a mix of forms and run it with `-it`. */
function generatedMakefiles(): string[] {
  const random = seededRandom(SEED);
  return Array.from({ length: MAKEFILE_COUNT }, () => {
    const count = 1 + Math.floor(random() * MAX_FORMS);
    const value = () => pick([GENERATOR, OTHER], random);
    const forms = Array.from({ length: count }, () => pick(FORMS, random)(value()));
    // A first plain value, so the variable is set and not read from the environment.
    return `${[PACKAGE_VARIABLE, `GEN := ${value()}`, ...forms].join("\n")}\n${RECIPE}`;
  });
}

/** The GNU make 4 binary to compare with, or undefined when there is none. */
function gnuMake(): string | undefined {
  const binary = process.env.GNU_MAKE ?? "make";
  const version = spawnSync(binary, ["--version"], { encoding: "utf8" });
  return version.status === 0 && GNU_MAKE_4_RE.test(version.stdout) ? binary : undefined;
}

const MAKE = gnuMake();
const folders: string[] = [];

// A skip must be seen: a run without GNU make 4 checks none of the cases here, and says so.
if (MAKE === undefined) {
  process.stderr.write(
    `GNU make parity skipped: "${process.env.GNU_MAKE ?? "make"}" is not GNU make 4 or later. ` +
      "Set GNU_MAKE to the path of one to run it.\n",
  );
}

/** Files beside the seeded ones: in the home folder, and more ignored files in the project. */
interface Outside {
  readonly home?: Readonly<Record<string, string>>;
  readonly unlisted?: Readonly<Record<string, string>>;
  /** The target make builds, `gen` by default. */
  readonly goal?: string;
}

/**
 * Whether GNU make runs the generator for the `gen` target of `text`, or undefined when make
 * stops first: a plain include of a missing file runs no recipe, so nothing is compared.
 */
function makeRunsGenerator(
  binary: string,
  text: string,
  outside: Outside = {},
): boolean | undefined {
  const folder = folderWith({ ...INCLUDED, ...UNLISTED, ...outside.unlisted, Makefile: text });
  const env = { ...process.env, HOME: folderWith(outside.home ?? {}) };
  const run = spawnSync(binary, ["-n", "-s", outside.goal ?? "gen"], {
    cwd: folder,
    encoding: "utf8",
    env,
    timeout: MAKE_TIMEOUT_MS,
  });
  if (run.status !== 0) {
    expect(run.stderr).toContain(NO_RULE_ERROR);
    return undefined;
  }
  return run.stdout.includes(GENERATOR);
}

/** A new folder that holds `files`, removed after the tests. */
function folderWith(files: Readonly<Record<string, string>>): string {
  const folder = mkdtempSync(join(tmpdir(), "make-parity-"));
  folders.push(folder);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
  return folder;
}

/** The Makefile after a migration that writes, and its manual steps. */
async function migratedMakefile(text: string, unlisted = UNLISTED) {
  const project = { "package.json": MANIFEST, Makefile: text, ...INCLUDED };
  const files = new InMemoryProjectFiles(project, [], {}, unlisted);
  const migration = await migrateProject(
    {
      files,
      rewriter: new StubCallbackRewriter(),
      scanner: new QuotedStringScanner(),
      readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
      logger: new RecordingLogger(),
    },
    { version: "1.0.0", isWrite: true },
  );
  const report = migration.files.find(({ path }) => path === "Makefile");
  return { text: files.files.get("Makefile") ?? "", steps: report?.manualSteps ?? [] };
}

afterAll(() => {
  for (const folder of folders) {
    rmSync(folder, { recursive: true, force: true });
  }
});

describe.skipIf(MAKE === undefined)("migrateProject and what GNU make runs", () => {
  it.each(generatedMakefiles().map((text, index) => [index, text] as const))(
    "migrateProject renames the flag of Makefile %i exactly where make runs the generator",
    async (_, text) => {
      const isGenerator = makeRunsGenerator(MAKE ?? "", text);

      const migrated = await migratedMakefile(text);

      const isRenamed = migrated.text.includes(MIGRATED_RECIPE);
      const expected = { isRenamed: isGenerator ?? isRenamed, steps: [] };
      expect({ isRenamed, steps: migrated.steps }).toEqual(expected);
    },
  );
});

/** The kinds of the manual steps of a migration. */
const kindsOf = (steps: readonly { readonly kind: string }[]): string[] =>
  steps.map(({ kind }) => kind);

describe.skipIf(MAKE === undefined)("migrateProject and files make reads from outside", () => {
  it.each([
    ["-include ~/.gen.mk"],
    ["include ~/.gen.mk"],
    ["-include $(wildcard ~/.gen.mk)"],
    ["-include ~/.g*.mk"],
  ])("migrateProject keeps the flags after %s, a file in the home folder", async (include) => {
    const text = `GEN := ${OTHER}\n${include}\n${RECIPE}`;

    const home = { ".gen.mk": `GEN := ${GENERATOR}\n` };

    const isGenerator = makeRunsGenerator(MAKE ?? "", text, { home });
    const migrated = await migratedMakefile(text, { ...UNLISTED, ...home });

    expect(isGenerator).toBe(true);
    expect(migrated.text).toBe(text);
    expect(kindsOf(migrated.steps)).toEqual(["variable-not-only-generator"]);
  });

  it.each([["-include lib/?.mk"], ["-include lib/??.mk"]])(
    "migrateProject keeps the flags after %s, which may match a non-ASCII name",
    async (include) => {
      const text = `GEN := ${OTHER}\n${include}\n${RECIPE}`;
      // Two bytes in UTF-8: make's own glob matches `??`, glibc's in a UTF-8 locale matches `?`.
      const unlisted = { "lib/\u00e9.mk": `GEN := ${GENERATOR}\n` };

      const isGenerator = makeRunsGenerator(MAKE ?? "", text, { unlisted });
      const migrated = await migratedMakefile(text, { ...UNLISTED, ...unlisted });

      expect(typeof isGenerator).toBe("boolean");
      expect(migrated.text).toBe(text);
      expect(kindsOf(migrated.steps)).toEqual(["variable-not-only-generator"]);
    },
  );

  it("migrateProject keeps the flags after an ignored file that names the generator", async () => {
    const text = `GEN := ${OTHER}\n-include .env.local\n${RECIPE}`;
    const unlisted = { ".env.local": `GEN := ${GENERATOR}\n` };

    const isGenerator = makeRunsGenerator(MAKE ?? "", text, { unlisted });
    const migrated = await migratedMakefile(text, { ...UNLISTED, ...unlisted });

    expect(isGenerator).toBe(true);
    expect(migrated.text).toBe(text);
    expect(kindsOf(migrated.steps)).toEqual([
      "variable-not-only-generator",
      "ignored-file-names-package",
    ]);
  });
});

describe.skipIf(MAKE === undefined)("migrateProject and pattern-specific variables", () => {
  it.each([
    ["gen%", "gen", "gen"],
    ["gen%", "genx", "genx"],
    ["%.ts", ".ts", ".ts"],
    ["%.ts", "a.ts", "a.ts"],
    ["a%a", "aa", "aa"],
    ["a%a", "aba", "aba"],
    ["a\\%b%", "a\\%b1", "a%b1"],
    ["a\\%b%", "ab1", "ab1"],
    ["g%n%", "gen%", "gen%"],
    ["a\\%b", "a\\%b", "a%b"],
  ])("migrateProject reads %s for the target %s as make does", async (pattern, target, goal) => {
    const text = `GEN := ${OTHER}\n${pattern}: GEN := ${GENERATOR}\n${target}:\n\t$(GEN) a.yaml -it\n`;

    const isGenerator = makeRunsGenerator(MAKE ?? "", text, { goal });
    const migrated = await migratedMakefile(text);

    const isRenamed = migrated.text.includes(MIGRATED_RECIPE);
    expect({ isRenamed, steps: migrated.steps }).toEqual({ isRenamed: isGenerator, steps: [] });
  });
});
