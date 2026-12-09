import type { FileMigration, ManualStep } from "../domain/migration-findings.js";
import { GENERATOR_COMMAND } from "../domain/package-names.js";
import { LOCK_FILES } from "./project-file-names.js";

/**
 * The class guard for an old generator name left without a word (ADR-048, twenty-first review).
 * The migration removes openapi-typescript, so any text that still names it after the run may
 * run a program that is no longer installed: a file the tool reads but could not rename in
 * (`IFS=,; C="npx,openapi-typescript"`), or one it does not read at all (`bin/gen` with a
 * shebang, `.vscode/tasks.json`, `.devcontainer/devcontainer.json`, `netlify.toml`,
 * `vercel.json`). Each such file whose migration gives no step of its own gets one step at the
 * first line that names the old generator. Lockfiles are the package manager's to write again.
 */

/**
 * The old generator's name as a whole word: at the start of a line or after a blank, a quote, a
 * path, list or brace separator or operator, and not part of another name (`openapi-typescript-x`,
 * `$(V)openapi-typescript`, whose expansion the readers follow). An escape before it
 * (`"npx\topenapi-typescript"` in a YAML or JSON string, `$'…\t…'`) may be a blank where the
 * text is read, so it starts a word too.
 */
const OLD_NAME_RE = /(?:^|(?<=[\s"'`=,;:|&({/@])|(?<=\\[tnrv]))openapi-typescript(?![\w-])/m;
const NEWLINE = "\n";
const PATH_SEPARATOR = "/";

/** The 1-based line of the first place a text names the old generator, or undefined. */
function firstNamingLine(text: string): number | undefined {
  const match = OLD_NAME_RE.exec(text);
  return match === null ? undefined : text.slice(0, match.index).split(NEWLINE).length;
}

/** The step for a file's text that still names the old generator (above), or none. */
function leftNameSteps(path: string, text: string): ManualStep[] {
  const line = firstNamingLine(text);
  const location = `${path}:${line}`;
  return line === undefined ? [] : [{ kind: "old-name-left", location, word: GENERATOR_COMMAND }];
}

/** A file's migration with the step for an old name it leaves without a step of its own. */
export function withLeftNameStep(path: string, migration: FileMigration): FileMigration {
  if (migration.manualSteps.length > 0) {
    return migration;
  }
  return { ...migration, manualSteps: leftNameSteps(path, migration.text) };
}

/** The steps for a file the migration does not read (above); none for a lockfile. */
export const unreadFileSteps = (path: string, text: string): ManualStep[] =>
  LOCK_FILES.has(path.split(PATH_SEPARATOR).at(-1) ?? "") ? [] : leftNameSteps(path, text);
