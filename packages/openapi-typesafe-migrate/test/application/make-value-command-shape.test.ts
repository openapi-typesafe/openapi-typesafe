import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

/**
 * A Makefile value left with the old name in command shape gets a step from the accounting
 * (round 28, s-open-quote-end; application/mention-accounting.ts). The quote of the value closes
 * in the recipe, so where the recipe pastes it the value is an argument of `echo` and no reader
 * gives it a step. The GNU make check of the same case (gnu-make-shared-pipelines.test.ts) runs
 * only where GNU make 4 is installed; this one reads the migration result alone.
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
const OPEN_QUOTE_END = [
  "SETUP = echo 'a; echo b; npx openapi-typescript a.yaml -it; echo b",
  "gen:",
  `\t${["$", "(SETUP)'"].join("")}`,
  "",
].join("\n");

async function migratedMakefile(text: string) {
  const files = new InMemoryProjectFiles({ "package.json": MANIFEST, Makefile: text }, [], {});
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
  const steps = migration.files.find((file) => file.path === "Makefile")?.manualSteps ?? [];
  return { text: files.files.get("Makefile"), steps };
}

describe("migrateProject and a make value left in command shape", () => {
  it("migrateProject gives a left-name step for a value whose quote closes in the recipe", async () => {
    const migrated = await migratedMakefile(OPEN_QUOTE_END);

    expect(migrated.text).toBe(OPEN_QUOTE_END);
    expect(migrated.steps).toEqual([
      expect.objectContaining({
        kind: "old-name-left",
        location: "Makefile:1",
        word: "openapi-typescript",
      }),
    ]);
  });
});
