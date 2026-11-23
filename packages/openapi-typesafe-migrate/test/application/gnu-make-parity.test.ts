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

/**
 * The tool reads a Makefile the way GNU make does. Earlier versions copied make's rules for
 * directive words, continuations and includes from memory and got forms wrong (`-include\`
 * then a new line, `override\vX`). Here GNU make itself runs `make -n` on seeded Makefiles that
 * mix those forms, and the tool must rename the generator's flag exactly where make runs the
 * generator, and change nothing where make runs another program. Without GNU make 4 or later
 * (macOS ships 3.81, Windows has none) the test is skipped; `GNU_MAKE` names another binary.
 */
const SEED = 4;
const MAKEFILE_COUNT = 120;
const MAX_FORMS = 4;
const MAKE_TIMEOUT_MS = 5000;
const GNU_MAKE_4_RE = /^GNU Make [4-9]/;

const GENERATOR = "npx openapi-typescript";
const OTHER = "docker compose run app";
const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
const RECIPE = "gen:\n\t$(GEN) a.yaml -it\n";
const MIGRATED_RECIPE = "\t$(GEN) a.yaml --immutable\n";

/** The files that some forms include, which set the variable. */
const INCLUDED: Readonly<Record<string, string>> = {
  "mk/generator.mk": `GEN := ${GENERATOR}\n`,
  "mk/other.mk": `GEN := ${OTHER}\n`,
};
const includedFile = (value: string): string =>
  value === GENERATOR ? "mk/generator.mk" : "mk/other.mk";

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
];

/** A seeded generator (mulberry32), so every run builds the same Makefiles. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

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
    return `${[`GEN := ${value()}`, ...forms].join("\n")}\n${RECIPE}`;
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

/** Whether GNU make runs the generator for the `gen` target of `text`. */
function makeRunsGenerator(binary: string, text: string): boolean {
  const folder = mkdtempSync(join(tmpdir(), "make-parity-"));
  folders.push(folder);
  for (const [path, content] of Object.entries({ ...INCLUDED, Makefile: text })) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
  const run = spawnSync(binary, ["-n", "-s", "gen"], {
    cwd: folder,
    encoding: "utf8",
    timeout: MAKE_TIMEOUT_MS,
  });
  expect(run.status, run.stderr).toBe(0);
  return run.stdout.includes(GENERATOR);
}

/** The Makefile after a migration that writes, and its manual steps. */
async function migratedMakefile(text: string) {
  const files = new InMemoryProjectFiles({ "package.json": MANIFEST, Makefile: text, ...INCLUDED });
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
      expect({ isRenamed, steps: migrated.steps }).toEqual({ isRenamed: isGenerator, steps: [] });
    },
  );
});
