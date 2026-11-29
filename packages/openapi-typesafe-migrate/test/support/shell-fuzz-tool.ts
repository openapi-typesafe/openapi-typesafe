import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import type { ManualStep } from "../../src/domain/migration-findings.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";
import type { FuzzCase } from "./shell-fuzz.js";
import type { ToolResult } from "./shell-fuzz-oracle.js";

/** The tool of the fuzz (shell-fuzz.ts) as this source runs it, in memory. */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });

const namedWord = (step: ManualStep): string | undefined =>
  step.kind === "old-name-in-command"
    ? step.word
    : step.kind === "old-package-file"
      ? step.path
      : undefined;

/** What the tool does with the file of a case, migrated in memory with writing. */
export async function toolResult(fuzz: FuzzCase): Promise<ToolResult> {
  const files = new InMemoryProjectFiles({ "package.json": MANIFEST, [fuzz.path]: fuzz.text });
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
  const steps = migration.files.find(({ path }) => path === fuzz.path)?.manualSteps ?? [];
  const words = steps.flatMap((step) => namedWord(step) ?? []);
  return { isRenamed: files.files.get(fuzz.path) !== fuzz.text, words, stepCount: steps.length };
}
