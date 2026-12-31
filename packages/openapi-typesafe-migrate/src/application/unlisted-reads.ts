import type { ProjectFiles, UnlistedRead } from "./ports.js";

/**
 * The project files as the migration reads them, keeping the unlisted files that were too large
 * to read (an ignored `.env` past the size the tool reads). A reader takes such a file as one
 * whose values it cannot know and keeps the flags it may affect; the report then names the file
 * among the skipped paths, so no file the run would read is left out without a word.
 */
export class UnlistedReads implements ProjectFiles {
  private readonly files: ProjectFiles;
  private readonly tooLarge = new Map<string, number>();

  constructor(files: ProjectFiles) {
    this.files = files;
  }

  listFiles: ProjectFiles["listFiles"] = () => this.files.listFiles();
  read: ProjectFiles["read"] = (path) => this.files.read(path);
  listFolder: ProjectFiles["listFolder"] = (path) => this.files.listFolder(path);
  readAbove: ProjectFiles["readAbove"] = (names) => this.files.readAbove(names);
  removeLeftovers: ProjectFiles["removeLeftovers"] = () => this.files.removeLeftovers();
  write: ProjectFiles["write"] = (path, text) => this.files.write(path, text);

  async readUnlisted(path: string): Promise<UnlistedRead> {
    const read = await this.files.readUnlisted(path);
    if (read.kind === "too-large") {
      this.tooLarge.set(path, read.limitBytes);
    }
    return read;
  }

  /** The unlisted files that were too large to read, by path, with the limit they passed. */
  tooLargeFiles(): { readonly path: string; readonly limitBytes: number }[] {
    return [...this.tooLarge.keys()]
      .sort()
      .map((path) => ({ path, limitBytes: this.tooLarge.get(path) ?? 0 }));
  }
}
