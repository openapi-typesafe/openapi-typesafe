import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import type { ManualStep } from "../../src/domain/migration-findings.js";
import { FLAG_RENAMES, MIGRATED_GENERATOR_COMMAND } from "../../src/domain/package-names.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";
import type { FuzzCase } from "./shell-fuzz.js";
import { brokenProperties, type ToolResult } from "./shell-fuzz-oracle.js";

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

/**
 * What the tool did, and whether it gave the generator a renamed flag under its old name (a
 * mixed rename, never right: atomic-renames.ts). Kept out of the oracle's code, whose hash the
 * recorded oracle answers name.
 */
export interface CheckedResult extends ToolResult {
  readonly isMixed?: boolean;
}

/** The broken properties of a case (shell-fuzz-oracle.ts), and a mixed rename. */
export const checkedProperties = (
  fuzz: FuzzCase,
  programs: readonly string[],
  tool: CheckedResult,
): string[] => [
  ...brokenProperties(fuzz, programs, tool),
  ...(tool.isMixed === true ? ["mixed rename: a renamed flag, the old generator name"] : []),
];

/** What the tool does with the file at `path` of a project, migrated in memory with writing. */
export async function fileResult(project: ProjectFiles, path: string): Promise<CheckedResult> {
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
  const after = files.files.get(path) ?? "";
  const isMixed =
    isMixedRename(project.files, files.files) ||
    (steps.length === 0 && hasNewNameWithOldFlag(after));
  // Only a mixed rename is marked, so a result without one keeps its old shape.
  return { isRenamed, words, stepCount: steps.length, ...(isMixed ? { isMixed } : {}) };
}

const count = (text: string, word: string): number => text.split(word).length - 1;

/**
 * Whether the migration gave the generator a renamed flag but renamed its name nowhere (outside
 * the manifest): the old generator would get the new flag (atomic-renames.ts).
 */
function isMixedRename(
  before: Readonly<Record<string, string>>,
  after: ReadonlyMap<string, string>,
): boolean {
  let addsFlag = false;
  let renamesName = false;
  for (const [path, text] of after) {
    const old = before[path] ?? "";
    addsFlag ||= [...FLAG_RENAMES.values()].some((flag) => count(text, flag) > count(old, flag));
    const isManifest = path === "package.json";
    renamesName ||=
      !isManifest &&
      count(text, MIGRATED_GENERATOR_COMMAND) > count(old, MIGRATED_GENERATOR_COMMAND);
  }
  return addsFlag && !renamesName;
}

/** An old flag as a word of its own: blanks or quotes around it. */
const OLD_FLAG_WORD_RE = new RegExp(
  `(?:^|[\\s'"])(?:${[...FLAG_RENAMES.keys()].join("|")})(?=$|[\\s'"=])`,
);

/** The end of the words of one command: an old flag after it belongs to another command. */
const COMMAND_END_RE = /[;|&`)\n]/;

/**
 * Whether the new generator runs with an old flag as a word of its own command: the other
 * direction of a mixed rename, which only a step may leave (atomic-renames.ts).
 */
const hasNewNameWithOldFlag = (text: string): boolean =>
  text
    .split(MIGRATED_GENERATOR_COMMAND)
    .slice(1)
    .some((after) => OLD_FLAG_WORD_RE.test(after.split(COMMAND_END_RE)[0] ?? ""));

/** What the tool does with the file of a case, beside a manifest that lists the old package. */
export const toolResult = (fuzz: FuzzCase): Promise<CheckedResult> =>
  fileResult(
    { files: { "package.json": MANIFEST, [fuzz.path]: fuzz.text }, unlisted: {} },
    fuzz.path,
  );

/** The decision a dump records: renamed, reported, nothing, or failed. */
export const decisionOf = ({ isRenamed, stepCount, isFailed }: ToolResult): string =>
  isFailed === true ? "failed" : isRenamed ? "renamed" : stepCount > 0 ? "reported" : "nothing";
