import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

/**
 * The decision dump of ADR-048 step 0 on the test fixtures: every project that a test builds
 * (recorded with RECORD_PROJECTS, in-memory-project-files.ts) is written to a folder of its own
 * and migrated by a built command in a dry run; each file's decision (renamed, reported,
 * nothing) and the words its steps name are written as one JSON line. Two dumps, of rc.16 and
 * of the tip, show every decision that changed; shell-fuzz-cli.ts does the same on the fuzz
 * corpus. The dumps of af0df619 and rc.16 (2026-11-29) are in decision-dumps/, with the
 * recorded projects and their differences (decision-diff.ts).
 *
 * Usage: node --import ./test/support/register-typescript-imports.mjs
 *   test/support/fixture-decisions.ts --projects <recorded.jsonl> --bin <command> --out <file>
 */

interface Project {
  readonly files: Readonly<Record<string, string>>;
  readonly unlisted: Readonly<Record<string, string>>;
}

interface LoggedFile {
  readonly path: string;
  readonly changes: readonly unknown[];
  readonly manualSteps: readonly { readonly word?: string; readonly path?: string }[];
}

const CLI_TIMEOUT_MS = 30_000;
/** A path that would leave the project folder, which no test of a file tree needs here. */
const OUTSIDE_RE = /^\/|(?:^|\/)\.\.(?:\/|$)|^[A-Za-z]:/;

const { values } = parseArgs({
  options: {
    projects: { type: "string" },
    bin: { type: "string" },
    out: { type: "string" },
  },
});

/** Writes a project's files, with its unlisted ones named in .gitignore, and lists them in git. */
function writeProject(folder: string, project: Project): void {
  const all = { ...project.files, ...project.unlisted };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  const ignored = Object.keys(project.unlisted).map((path) => `/${path}`);
  if (ignored.length > 0 && project.files[".gitignore"] === undefined) {
    writeFileSync(join(folder, ".gitignore"), `${ignored.join("\n")}\n`);
  }
  spawnSync("git", ["init", "-q", "."], { cwd: folder });
  spawnSync("git", ["add", "-A"], { cwd: folder });
}

/** The decision of each file of a project, or the failure of the command. */
function decisionsOf(command: string, project: Project): unknown {
  const folder = mkdtempSync(join(tmpdir(), "fixture-decisions-"));
  try {
    writeProject(folder, project);
    const log = join(folder, "migrate-log.jsonl");
    spawnSync(command, ["--log", log], { cwd: folder, timeout: CLI_TIMEOUT_MS });
    if (!existsSync(log)) {
      return "failed";
    }
    return readFileSync(log, "utf8")
      .split("\n")
      .filter((line) => line.includes('"file_migrated"'))
      .map((line) => JSON.parse(line) as LoggedFile)
      .map(({ path, changes, manualSteps }) => ({
        path,
        decision: changes.length > 0 ? "renamed" : manualSteps.length > 0 ? "reported" : "nothing",
        words: manualSteps.flatMap((step) => step.word ?? step.path ?? []),
      }))
      .sort((a, b) => a.path.localeCompare(b.path, "en"));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const projects = [
  ...new Set(
    readFileSync(values.projects ?? "", "utf8")
      .split("\n")
      .filter(Boolean),
  ),
]
  .map((line) => JSON.parse(line) as Project)
  .filter((project) =>
    Object.keys({ ...project.files, ...project.unlisted }).every((path) => !OUTSIDE_RE.test(path)),
  );
const lines = projects.map((project, index) =>
  JSON.stringify({ index, decisions: decisionsOf(values.bin ?? "", project) }),
);
writeFileSync(values.out ?? "", `${lines.join("\n")}\n`);
process.stdout.write(`${projects.length} projects\n`);
