import { rmSync } from "node:fs";
import { type FileHandle, lstat, open, readdir, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { StopSignals } from "../stop-signals/stop-signals.js";
import { isTemporaryName, type TemporaryNames } from "./temporary-names.js";

const PERMISSION_BITS = 0o7777;
/** Only the owner can read the new text until it has the mode of the file it replaces. */
const TEMPORARY_MODE = 0o600;
/** Creates the file, and fails where anything has its name, a link included. */
const CREATE_ONLY = "wx";
const MISSING_CODE = "ENOENT";
/** The codes of a folder that may be written to but not listed. */
const NOT_ALLOWED_CODES: ReadonlySet<string> = new Set(["EACCES", "EPERM"]);

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? "";

/** An entry of a folder. */
interface FolderEntry {
  readonly name: string;
  readonly isFile: () => boolean;
}

/** The file system calls of a replacement. */
export interface ReplacementFileSystem {
  readonly lstat: (path: string) => Promise<{ readonly mode: number; readonly nlink: number }>;
  readonly open: (
    path: string,
    flags: string,
    mode: number,
  ) => Promise<Pick<FileHandle, "writeFile" | "chmod" | "close">>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly unlink: (path: string) => Promise<void>;
  readonly readdir: (folder: string) => Promise<readonly FolderEntry[]>;
  /** Removes a file, if there is one, before a signal ends the process. */
  readonly removeNow: (path: string) => void;
}

export const NODE_REPLACEMENT_FILE_SYSTEM: ReplacementFileSystem = {
  lstat,
  open,
  rename,
  unlink,
  readdir: (folder) => readdir(folder, { withFileTypes: true }),
  removeNow: (path) => rmSync(path, { force: true }),
};

/** What the replacement of a file left as it was. */
export interface Replacement {
  /** How many names the old file had: another hard link to it keeps the old text. */
  readonly linkCount: number;
  /** The temporary files next to it that another run may still use, found once for a folder. */
  readonly unsureFiles: readonly string[];
}

/**
 * Replaces files whole: the new text goes to a temporary file in the same folder, which is then
 * renamed over the old one. So a run that stops leaves the old text or the new one, never a part,
 * and the write never goes through a link.
 */
export class FileReplacer {
  readonly #fileSystem: ReplacementFileSystem;
  readonly #stopSignals: StopSignals;
  readonly #names: TemporaryNames;
  /** The temporary files that exist or are being made, which a stop signal removes. */
  readonly #temporaries = new Set<string>();
  /** The folders whose leftovers of earlier runs were looked for. */
  readonly #cleanedFolders = new Set<string>();
  #isWatchingStops = false;

  constructor(fileSystem: ReplacementFileSystem, stopSignals: StopSignals, names: TemporaryNames) {
    this.#fileSystem = fileSystem;
    this.#stopSignals = stopSignals;
    this.#names = names;
  }

  /** Whether a temporary file is of a run that is certainly over (temporary-names.ts). */
  isFinished(name: string): boolean {
    return this.#names.ownerOf(name) === "finished-run";
  }

  /** Gives the file at `target`, a real path, the new text and its old mode. */
  async replace(target: string, text: string): Promise<Replacement> {
    this.#watchStops();
    const { mode, nlink } = await this.#fileSystem.lstat(target);
    const folder = dirname(target);
    const unsureFiles = await this.#cleanFolder(folder);
    const temporary = join(folder, this.#names.own);
    this.#temporaries.add(temporary);
    try {
      await this.#moveInto(target, temporary, { text, mode });
    } finally {
      this.#temporaries.delete(temporary);
    }
    return { linkCount: nlink, unsureFiles };
  }

  /**
   * Listens for stop signals from the first write on, and to the end of the process: a listener
   * taken off between two writes could swallow a signal that came in just before.
   */
  #watchStops(): void {
    if (this.#isWatchingStops) {
      return;
    }
    this.#isWatchingStops = true;
    this.#stopSignals.beforeStop(() => {
      for (const temporary of this.#temporaries) {
        this.#fileSystem.removeNow(temporary);
      }
    });
  }

  /**
   * Removes the temporary files of finished runs from a folder, and gives those that may be in
   * use. The name is the tool's own, so such a file holds nothing of the user's; a link or a
   * folder of that name is none of the tool's and stays.
   */
  async #cleanFolder(folder: string): Promise<string[]> {
    if (this.#cleanedFolders.has(folder)) {
      return [];
    }
    this.#cleanedFolders.add(folder);
    const left: string[] = [];
    for (const entry of await this.#entriesOf(folder)) {
      const isOther = isTemporaryName(entry.name) && entry.name !== this.#names.own;
      const path = join(folder, entry.name);
      if (isOther && !(entry.isFile() && (await this.#removeFinished(entry.name, path)))) {
        left.push(path);
      }
    }
    return left;
  }

  async #entriesOf(folder: string): Promise<readonly FolderEntry[]> {
    try {
      return await this.#fileSystem.readdir(folder);
    } catch (error) {
      if (NOT_ALLOWED_CODES.has(codeOf(error))) {
        // A leftover there blocks no write, and nobody but the owner can see it.
        return [];
      }
      throw error;
    }
  }

  /** Removes the temporary file of a finished run; gives whether it is gone. */
  async #removeFinished(name: string, path: string): Promise<boolean> {
    return this.isFinished(name) && (await this.#remove(path));
  }

  /** Removes a temporary file; gives false where the folder does not allow it. */
  async #remove(path: string): Promise<boolean> {
    try {
      await this.#fileSystem.unlink(path);
      return true;
    } catch (error) {
      if (codeOf(error) === MISSING_CODE) {
        return true;
      }
      if (NOT_ALLOWED_CODES.has(codeOf(error))) {
        return false;
      }
      throw error;
    }
  }

  /** Writes the temporary file and renames it; a failure after its creation removes it. */
  async #moveInto(
    target: string,
    temporary: string,
    { text, mode }: { readonly text: string; readonly mode: number },
  ): Promise<void> {
    const handle = await this.#fileSystem.open(temporary, CREATE_ONLY, TEMPORARY_MODE);
    try {
      try {
        await handle.writeFile(text, { encoding: "utf8" });
        // The mode is set after the write, because the mode of `open` is reduced by the umask.
        await handle.chmod(mode & PERMISSION_BITS);
      } finally {
        await handle.close();
      }
      await this.#fileSystem.rename(temporary, target);
    } catch (error) {
      await this.#remove(temporary);
      throw error;
    }
  }
}
