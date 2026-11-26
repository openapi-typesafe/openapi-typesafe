import { describe, expect, it } from "vitest";
import { MAKE, makeDryRun, migratedMakefile as migratedFiles } from "../support/gnu-make.js";
import { seededRandom } from "../support/seeded-random.js";

/**
 * The tool reads a Makefile the way GNU make does. Earlier versions copied make's rules for
 * directive words, continuations and includes from memory and got forms wrong (`-include\`
 * then a new line, `override\vX`). Here GNU make itself runs `make -n` on seeded Makefiles that
 * mix those forms, and the tool must rename the generator's flag exactly where make runs the
 * generator, and change nothing where make runs another program (test/support/gnu-make.ts says
 * when it is skipped). CI runs it on Ubuntu, whose make is GNU make 4.
 */
const SEED = 4;
const MAKEFILE_COUNT = 160;
const MAX_FORMS = 4;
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
  const files = { ...INCLUDED, ...UNLISTED, ...outside.unlisted, Makefile: text };
  const run = makeDryRun(binary, { files, home: outside.home ?? {}, goal: outside.goal ?? "gen" });
  if (run.status !== 0) {
    expect(run.stderr).toContain(NO_RULE_ERROR);
    return undefined;
  }
  return run.stdout.includes(GENERATOR);
}

/** The Makefile `text` beside the included files, with `unlisted` on disk, migrated. */
const migratedMakefile = (text: string, unlisted = UNLISTED) =>
  migratedFiles({ Makefile: text, ...INCLUDED }, unlisted);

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
