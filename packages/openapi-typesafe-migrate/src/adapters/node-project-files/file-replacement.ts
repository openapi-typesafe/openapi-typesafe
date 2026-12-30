import { rmSync } from "node:fs";
import { type FileHandle, lstat, open, rename, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { StopSignals } from "../stop-signals/stop-signals.js";

/** The new text is written next to the file under this suffix, then renamed over it. */
const TEMPORARY_SUFFIX = ".openapi-typesafe-migrate.tmp";
const PERMISSION_BITS = 0o7777;
/** Only the owner can read the new text until it has the mode of the file it replaces. */
const TEMPORARY_MODE = 0o600;
/** Creates the file, and fails where anything has its name, a link included. */
const CREATE_ONLY = "wx";
const MISSING_CODE = "ENOENT";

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
  /** Removes a file, if there is one, before a signal ends the process. */
  readonly removeNow: (path: string) => void;
}

export const NODE_REPLACEMENT_FILE_SYSTEM: ReplacementFileSystem = {
  lstat,
  open,
  rename,
  unlink,
  removeNow: (path) => rmSync(path, { force: true }),
};

/**
 * Replaces files whole: the new text goes to a temporary file in the same folder, which is then
 * renamed over the old one. So a run that stops leaves the old text or the new one, never a part,
 * and the write never goes through a link.
 */
export class FileReplacer {
  readonly #fileSystem: ReplacementFileSystem;
  readonly #stopSignals: StopSignals;
  /** The temporary files that exist or are being made, which a stop signal removes. */
  readonly #temporaries = new Set<string>();
  #isWatchingStops = false;

  constructor(fileSystem: ReplacementFileSystem, stopSignals: StopSignals) {
    this.#fileSystem = fileSystem;
    this.#stopSignals = stopSignals;
  }

  /**
   * Gives the file at `target`, a real path, the new text and its old mode. Resolves to how many
   * names the old file had: another hard link to it keeps the old text.
   */
  async replace(target: string, text: string): Promise<{ readonly linkCount: number }> {
    this.#watchStops();
    const { mode, nlink } = await this.#fileSystem.lstat(target);
    const temporary = join(dirname(target), `.${basename(target)}${TEMPORARY_SUFFIX}`);
    await this.#removeLeftover(temporary);
    this.#temporaries.add(temporary);
    try {
      await this.#moveInto(target, temporary, { text, mode });
    } finally {
      this.#temporaries.delete(temporary);
    }
    return { linkCount: nlink };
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
   * Removes the temporary file of a run that was killed. The name is the tool's own, so the file
   * holds nothing of the user's; a link of that name is removed, not followed.
   */
  async #removeLeftover(temporary: string): Promise<void> {
    try {
      await this.#fileSystem.unlink(temporary);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== MISSING_CODE) {
        throw error;
      }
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
      await this.#removeLeftover(temporary);
      throw error;
    }
  }
}
