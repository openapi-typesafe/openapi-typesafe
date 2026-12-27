import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { type FileProblems, InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

/** Projects of a Makefile and the files it includes, migrated, for the include tests. */

export const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

/** The text `$(name)` of a make reference. */
export const use = (name: string): string => ["$(", name, ")"].join("");

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
export const DOCKER_COMPOSE = "DC := docker compose";
export const SHELL_RECIPE = lines("sh:", `\t${use("DC")} exec -it app sh`);
export const KEPT_STEP = "variable-not-only-generator";

/** A project migrated with writing: its files after, and the manual steps of each file. */
export async function migrated(
  project: Readonly<Record<string, string>>,
  problems: FileProblems = {},
  unlisted: Readonly<Record<string, string>> = {},
) {
  const manifest = { "package.json": MANIFEST, ...project };
  const files = new InMemoryProjectFiles(manifest, [], problems, unlisted);
  const dependencies = {
    files,
    rewriter: new StubCallbackRewriter(),
    scanner: new QuotedStringScanner(),
    readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
    logger: new RecordingLogger(),
  };
  const result = await migrateProject(dependencies, { version: "1.0.0", isWrite: true });
  const stepsOf = (path: string) =>
    result.files.find((file) => file.path === path)?.manualSteps.map((step) => step.kind) ?? [];
  const steps = (path: string) =>
    result.files.find((file) => file.path === path)?.manualSteps ?? [];
  return { files: files.files, stepsOf, steps, reports: result.files };
}
