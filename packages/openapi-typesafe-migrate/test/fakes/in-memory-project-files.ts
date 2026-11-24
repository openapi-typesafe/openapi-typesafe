import type {
  FileProblem,
  FileRead,
  FileWrite,
  ProjectFileList,
  ProjectFiles,
  SkippedFile,
  UnlistedRead,
} from "../../src/application/ports.js";
import { type FolderListing, folderEntriesOf } from "../../src/domain/make-wildcards.js";

/**
 * Files the fake cannot read or write, each with the problem it gives; `special` paths are on
 * disk but are no regular file (a pipe, a link), so a read outside the listing is "unknown".
 */
export interface FileProblems {
  readonly unreadable?: Readonly<Record<string, FileProblem>>;
  readonly unwritable?: Readonly<Record<string, FileProblem>>;
  readonly special?: readonly string[];
}

/**
 * A project tree in memory; `written` records every write in order. `unlisted` files are on
 * disk but not in the listing, as a file that `.gitignore` names.
 */
export class InMemoryProjectFiles implements ProjectFiles {
  readonly files: Map<string, string>;
  readonly written: string[] = [];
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
    return Promise.resolve(text === undefined ? { kind: "missing" } : { kind: "read", text });
  }

  listFolder(path: string): Promise<FolderListing> {
    const paths = [...this.files.keys(), ...this.#unlisted.keys()];
    const entries = folderEntriesOf(paths, this.#problems.special)(path);
    return Promise.resolve(entries ?? { files: [], folders: [], others: [] });
  }

  write(path: string, text: string): Promise<FileWrite> {
    const problem = this.#problems.unwritable?.[path];
    if (problem !== undefined) {
      return Promise.resolve({ kind: "failed", reason: problem });
    }
    this.files.set(path, text);
    this.written.push(path);
    return Promise.resolve({ kind: "written" });
  }
}
