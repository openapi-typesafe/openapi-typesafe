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

/** The tool of the fuzz (shell-fuzz.ts) and of the decision dumps as this source runs it. */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });

const namedWord = (step: ManualStep): string | undefined =>
  step.kind === "old-name-in-command"
    ? step.word
    : step.kind === "old-package-file"
      ? step.path
      : undefined;

/** A project: its listed files and the ignored ones on disk. */
export interface ProjectFiles {
  readonly files: Readonly<Record<string, string>>;
  readonly unlisted: Readonly<Record<string, string>>;
}

/** What the tool does with the file at `path` of a project, migrated in memory with writing. */
export async function fileResult(project: ProjectFiles, path: string): Promise<ToolResult> {
  const files = new InMemoryProjectFiles(project.files, [], {}, project.unlisted);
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
  const steps = migration.files.find((file) => file.path === path)?.manualSteps ?? [];
  const words = steps.flatMap((step) => namedWord(step) ?? []);
  const isRenamed = files.files.get(path) !== project.files[path];
  return { isRenamed, words, stepCount: steps.length };
}

/** What the tool does with the file of a case, beside a manifest that lists the old package. */
export const toolResult = (fuzz: FuzzCase): Promise<ToolResult> =>
  fileResult(
    { files: { "package.json": MANIFEST, [fuzz.path]: fuzz.text }, unlisted: {} },
    fuzz.path,
  );

/** The decision a dump records: renamed, reported, nothing, or failed. */
export const decisionOf = ({ isRenamed, stepCount, isFailed }: ToolResult): string =>
  isFailed === true ? "failed" : isRenamed ? "renamed" : stepCount > 0 ? "reported" : "nothing";
