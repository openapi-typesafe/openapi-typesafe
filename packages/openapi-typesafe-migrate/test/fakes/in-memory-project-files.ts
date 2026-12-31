import { appendFileSync } from "node:fs";
import type {
  FileProblem,
  FileRead,
  FileWrite,
  OuterFile,
  ProjectFileList,
  ProjectFiles,
  SkippedFile,
  UnlistedRead,
} from "../../src/application/ports.js";
import { type FolderListing, folderEntriesOf } from "../../src/domain/make-wildcards.js";

/**
 * Files the fake cannot read or write, each with the problem it gives; `special` paths are on
 * disk but are no regular file (a pipe, a link), so a read outside the listing is "unknown";
 * `tooLarge` paths are regular files past the size a read outside the listing takes; `unfinished`
 * are the temporary files of other runs that every write finds, `leftovers` those of finished runs
 * that cannot be removed.
 */
export interface FileProblems {
  readonly unreadable?: Readonly<Record<string, FileProblem>>;
  readonly unwritable?: Readonly<Record<string, FileProblem>>;
  readonly special?: readonly string[];
  readonly tooLarge?: readonly string[];
  readonly unfinished?: readonly string[];
  readonly leftovers?: readonly string[];
}

/** The folder part of a path that leads above the project: `../../` of `../../package.json`. */
const ABOVE_RE = /^(?:\.\.\/)+/;

/** The size limit the fake gives for a `tooLarge` file, as the Node adapter's. */
export const FAKE_UNLISTED_LIMIT_BYTES = 1_048_576;

/**
 * With RECORD_PROJECTS set to a file, each project a test builds is added to it as a JSON line,
 * so the decisions of two versions of the tool can be compared on every fixture (ADR-048 step 0,
 * test/support/fixture-decisions.ts). Tests do not set it.
 */
function recordProject(
  files: Readonly<Record<string, string>>,
  unlisted: Readonly<Record<string, string>>,
): void {
  const record = process.env.RECORD_PROJECTS;
  if (record !== undefined && record !== "") {
    appendFileSync(record, `${JSON.stringify({ files, unlisted })}\n`);
  }
}

/**
 * A project tree in memory; `written` records every write in order. `unlisted` files are on
 * disk but not in the listing, as a file that `.gitignore` names, or above the project
 * (`../package.json`).
 */
export class InMemoryProjectFiles implements ProjectFiles {
  readonly files: Map<string, string>;
  readonly written: string[] = [];
  hasRemovedLeftovers = false;
  readonly #skipped: readonly SkippedFile[];
  readonly #problems: FileProblems;
  readonly #unlisted: ReadonlyMap<string, string>;

  constructor(
    files: Readonly<Record<string, string>>,
    skipped: readonly SkippedFile[] = [],
    problems: FileProblems = {},
    unlisted: Readonly<Record<string, string>> = {},
  ) {
    this.files = new Map(Object.entries(files));
    recordProject(files, unlisted);
    this.#skipped = skipped;
    this.#problems = problems;
    this.#unlisted = new Map(Object.entries(unlisted));
  }

  listFiles(): Promise<ProjectFileList> {
    return Promise.resolve({ files: [...this.files.keys()], skipped: this.#skipped });
  }

  read(path: string): Promise<FileRead> {
    const problem = this.#problems.unreadable?.[path];
    const text = this.files.get(path) ?? this.#unlisted.get(path);
    if (problem !== undefined || text === undefined) {
      return Promise.resolve({
        kind: "skipped",
        reason: problem ?? { kind: "io-error", code: "ENOENT" },
      });
    }
    return Promise.resolve({ kind: "read", text });
  }

  /** A path is missing when the fake has no text for it, no problem reading it, no entry. */
  readUnlisted(path: string): Promise<UnlistedRead> {
    const text = this.files.get(path) ?? this.#unlisted.get(path);
    const isSpecial = this.#problems.special?.includes(path) === true;
    if (isSpecial || this.#problems.unreadable?.[path] !== undefined) {
      return Promise.resolve({ kind: "unknown" });
    }
    if (this.#problems.tooLarge?.includes(path) === true) {
      return Promise.resolve({ kind: "too-large", limitBytes: FAKE_UNLISTED_LIMIT_BYTES });
    }
    return Promise.resolve(text === undefined ? { kind: "missing" } : { kind: "read", text });
  }

  listFolder(path: string): Promise<FolderListing> {
    const paths = [...this.files.keys(), ...this.#unlisted.keys()];
    const entries = folderEntriesOf(paths, this.#problems.special)(path);
    return Promise.resolve(entries ?? { files: [], folders: [], others: [] });
  }

  readAbove(names: readonly string[]): Promise<readonly OuterFile[]> {
    const above = [...this.#unlisted].map(([path, text]) => ({ path, text }));
    const depth = (path: string): number => ABOVE_RE.exec(path)?.[0].length ?? 0;
    return Promise.resolve(
      above
        .filter(({ path }) => depth(path) > 0 && names.includes(path.slice(depth(path))))
        .sort((one, other) => depth(one.path) - depth(other.path)),
    );
  }

  removeLeftovers(): Promise<readonly string[]> {
    this.hasRemovedLeftovers = true;
    return Promise.resolve(this.#problems.leftovers ?? []);
  }

  write(path: string, text: string): Promise<FileWrite> {
    const problem = this.#problems.unwritable?.[path];
    if (problem !== undefined) {
      return Promise.resolve({ kind: "failed", reason: problem });
    }
    this.files.set(path, text);
    this.written.push(path);
    const { unfinished = [] } = this.#problems;
    return Promise.resolve({ kind: "written", unfinished });
  }
}
