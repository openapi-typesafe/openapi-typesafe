import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { GENERATOR_COMMAND } from "../../src/domain/package-names.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

/**
 * The shell cases of the simplification's thirteenth review round: a command substitution as a
 * flag word (backquotes, `$(…)` nested in `$(…)`) and a positional parameter (`$1`, `"$1"`,
 * `${1}`, `$2`) are words the run fills, so the generator keeps its old name with a step, unless
 * the script sets the parameters itself (`set -- …`) and they hold no old flag.
 */

const readers = { json: createJsonTextReader(), yaml: createYamlTextReader() };
const MANIFEST = JSON.stringify({ devDependencies: { [GENERATOR_COMMAND]: "7.0.0" } });
const COMMAND = "npx openapi-typescript a.yaml";

/** What the migration does in gen.sh: renames, keeps the generator with a step, or leaves it. */
async function outcomeOf(script: string, extra: Readonly<Record<string, string>> = {}) {
  const fake = new InMemoryProjectFiles({ "package.json": MANIFEST, "gen.sh": script, ...extra });
  const dependencies = { files: fake, readers, logger: new RecordingLogger() };
  const result = await migrateProject(
    { ...dependencies, rewriter: new StubCallbackRewriter(), scanner: new QuotedStringScanner() },
    { version: "1.0.0", isWrite: false },
  );
  const report = result.files.find((file) => file.path === "gen.sh");
  if (report === undefined) {
    return "none";
  }
  return report.manualSteps.length === 0 ? "renamed" : "step";
}

/** `depth` substitutions of `echo` around `inner`. */
const nested = (inner: string, depth: number): string =>
  `${"$(echo ".repeat(depth)}${inner}${")".repeat(depth)}`;

describe("a command substitution as a flag word", () => {
  it.each([
    ["backquotes that read a file", `${COMMAND} \`cat flags.txt\`\n`],
    ["a substitution nested two deep", `${COMMAND} ${nested("$(printf %s -it)", 2)}\n`],
    ["a substitution nested seventeen deep", `${COMMAND} ${nested("$(printf %s -it)", 17)}\n`],
  ])("migrateProject keeps the generator with %s and names it in a step", async (_, script) => {
    expect(await outcomeOf(script, { "flags.txt": "-it\n" })).toBe("step");
  });
});

describe("a positional parameter as a flag word", () => {
  it.each([
    ["$1", `${COMMAND} $1\n`],
    ['"$1"', `${COMMAND} "$1"\n`],
    [`\${1}`, `${COMMAND} \${1}\n`],
    ["$2", `${COMMAND} $2\n`],
    ["$1 after a shift", `shift\n${COMMAND} $1\n`],
    ["$1 after a set in a branch", `[ -n "$X" ] && set -- --alphabetize\n${COMMAND} $1\n`],
  ])("migrateProject keeps the generator with %s that no caller gives", async (_, script) => {
    expect(await outcomeOf(script)).toBe("step");
  });

  it("migrateProject keeps the generator with $1 that set -- gives an old flag", async () => {
    expect(await outcomeOf(`set -- -it\n${COMMAND} $1\n`)).toBe("step");
  });

  it("migrateProject renames the generator with $1 that set -- gives a current flag", async () => {
    expect(await outcomeOf(`set -- --alphabetize\n${COMMAND} $1\n`)).toBe("renamed");
  });

  it("migrateProject keeps the generator with $1 that a package script gives an old flag", async () => {
    const manifest = JSON.stringify({
      devDependencies: { [GENERATOR_COMMAND]: "7.0.0" },
      scripts: { gen: "sh gen.sh -it" },
    });

    expect(await outcomeOf(`${COMMAND} $1\n`, { "package.json": manifest })).toBe("step");
  });
});
