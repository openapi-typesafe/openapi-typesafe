import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { GENERATOR_COMMAND } from "../../src/domain/package-names.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";
import { BASH5, bash5For } from "../support/bash-oracle.js";
import { argvRunner, renamedArgument } from "../support/shell-argv.js";

/**
 * A function of a sourced file sees what its callers set, as the simplification's ninth round
 * asked (sourced-function-callers.ts): when every file that names the sourced file is a script
 * the migration reads, the body is read with the joined values of the calls. Bash 5 runs each
 * caller with the sourced file before and after the migration, and the argv is compared.
 */

const LIBRARY = "lib.sh";
const BODY = "gen() {\n  npx openapi-typescript a.yaml $FLAGS\n}\n";
const caller = (flags: string) => `#!/bin/sh\n. ./${LIBRARY}\n${flags}gen\n`;

const readers = { json: createJsonTextReader(), yaml: createYamlTextReader() };
const MANIFEST = JSON.stringify({ devDependencies: { [GENERATOR_COMMAND]: "7.0.0" } });

/** The written files and the report of the sourced file, for a project with the files. */
async function migrateFiles(files: Readonly<Record<string, string>>) {
  const fake = new InMemoryProjectFiles({ "package.json": MANIFEST, ...files });
  const result = await migrateProject(
    {
      files: fake,
      rewriter: new StubCallbackRewriter(),
      scanner: new QuotedStringScanner(),
      readers,
      logger: new RecordingLogger(),
    },
    { version: "1.0.0", isWrite: true },
  );
  const report = result.files.find((file) => file.path === LIBRARY);
  return { report, written: (path: string) => fake.files.get(path) ?? "" };
}

/** The argv each caller gives the generator, with the sourced file as `library` holds it. */
function argvOf(callers: readonly string[], library: string): string[][] {
  if (BASH5 === undefined) {
    return [];
  }
  const runner = argvRunner(BASH5, { [LIBRARY]: library });
  try {
    return callers.map((text) => runner.run(text, { environment: { FLAGS: "-it" } }));
  } finally {
    runner.close();
  }
}

const KNOWN: readonly [string, Readonly<Record<string, string>>][] = [
  ["one caller that sets a new flag", { "gen.sh": caller("FLAGS=--alphabetize\n") }],
  [
    "two callers that set new flags",
    { "gen.sh": caller("FLAGS=--alphabetize\n"), "b.sh": caller("FLAGS=--immutable\n") },
  ],
  ["a caller with no flags", { "gen.sh": caller("FLAGS=\n") }],
];

const OPEN: readonly [string, Readonly<Record<string, string>>, Record<string, unknown>][] = [
  [
    "a caller that sets an old flag",
    { "gen.sh": caller("FLAGS=-it\n") },
    { keptFlags: ["-it"], blockedBy: "$FLAGS" },
  ],
  ["a caller that gives the run's flags", { "gen.sh": caller("") }, { blockedBy: "$FLAGS" }],
  [
    "a file the migration does not read as a caller",
    { "gen.sh": caller("FLAGS=--alphabetize\n"), "run.py": `os.system(". ./${LIBRARY} && gen")\n` },
    { blockedBy: "$FLAGS", blockerValue: "unknown" },
  ],
  [
    "a call that eval makes",
    { "gen.sh": `${caller("FLAGS=--alphabetize\n")}eval gen\n` },
    { blockedBy: "$FLAGS", blockerValue: "unknown" },
  ],
];

describe("a function of a sourced file, read with its callers", () => {
  it.for(KNOWN)(
    "%s renames the body, and bash runs the renamed argv",
    async ([, files], context) => {
      bash5For(context);
      const callers = Object.values(files);

      const { report, written } = await migrateFiles({ [LIBRARY]: BODY, ...files });

      expect(report?.manualSteps).toEqual([]);
      expect(argvOf(callers, written(LIBRARY))).toEqual(
        argvOf(callers, BODY).map((argv) => argv.map(renamedArgument)),
      );
    },
  );

  it.each(OPEN)("%s keeps the body with a step", async (_, files, step) => {
    const { report, written } = await migrateFiles({ [LIBRARY]: BODY, ...files });

    expect(written(LIBRARY)).toBe(BODY);
    expect(report?.manualSteps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", word: GENERATOR_COMMAND, ...step }),
    ]);
  });
});
