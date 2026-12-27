import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { GENERATOR_COMMAND } from "../../src/domain/package-names.js";
import {
  FAKE_UNLISTED_LIMIT_BYTES,
  InMemoryProjectFiles,
} from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

/**
 * A file the project does not list (git ignores `.env`) that a Makefile includes or a Compose
 * file names, larger than the tool reads: the reader keeps the flags it may affect, and the
 * report names the file among the skipped paths, so it is never left out without a word.
 */

const readers = { json: createJsonTextReader(), yaml: createYamlTextReader() };
const MANIFEST = JSON.stringify({ devDependencies: { [GENERATOR_COMMAND]: "7.0.0" } });
const TOO_LARGE = { kind: "unlisted-too-large", limitBytes: FAKE_UNLISTED_LIMIT_BYTES };

async function migrated(files: Readonly<Record<string, string>>) {
  const fake = new InMemoryProjectFiles(
    { "package.json": MANIFEST, ...files },
    [],
    { tooLarge: [".env"] },
    { ".env": "FLAGS=-it\n" },
  );
  const dependencies = { files: fake, readers, logger: new RecordingLogger() };
  return migrateProject(
    { ...dependencies, rewriter: new StubCallbackRewriter(), scanner: new QuotedStringScanner() },
    { version: "1.0.0", isWrite: false },
  );
}

describe("an unlisted file too large to read", () => {
  it.each([
    [
      "a Makefile that includes it",
      "Makefile",
      "include .env\ngen:\n\tnpx openapi-typescript a.yaml $(FLAGS)\n",
    ],
    [
      "a Compose file that names it as an env file",
      "compose.yaml",
      "services:\n  a:\n    image: node\n    env_file: .env\n" +
        "    command: npx openapi-typescript a.yaml $$FLAGS\n",
    ],
  ])(
    "migrateProject with %s names the file as skipped and keeps the flags",
    async (_, path, text) => {
      const result = await migrated({ [path]: text });

      expect(result.skipped).toEqual([{ path: ".env", reason: TOO_LARGE }]);
      expect(result.files.find((file) => file.path === path)?.manualSteps).not.toEqual([]);
    },
  );

  it("migrateProject names no file that no reader needs", async () => {
    const result = await migrated({ "gen.sh": "npx openapi-typescript a.yaml -it\n" });

    expect(result.skipped).toEqual([]);
  });
});
