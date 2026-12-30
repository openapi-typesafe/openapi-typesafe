import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FileReplacer,
  NODE_REPLACEMENT_FILE_SYSTEM,
  type ReplacementFileSystem,
} from "../../src/adapters/node-project-files/file-replacement.js";
import { ManualStopSignals } from "../fakes/manual-stop-signals.js";

const TEMPORARY = ".a.ts.openapi-typesafe-migrate.tmp";
const DISK_FULL = Object.assign(new Error("ENOSPC: no space left on device, write"), {
  code: "ENOSPC",
});

/** The real file system, on a disk that is full after the first characters of a text. */
const FULL_DISK: ReplacementFileSystem = {
  ...NODE_REPLACEMENT_FILE_SYSTEM,
  open: async (path, flags, mode) => {
    const handle = await NODE_REPLACEMENT_FILE_SYSTEM.open(path, flags, mode);
    return {
      chmod: (bits) => handle.chmod(bits),
      close: () => handle.close(),
      writeFile: async () => {
        await handle.writeFile("ne");
        throw DISK_FULL;
      },
    };
  },
};

describe("FileReplacer", () => {
  let folder: string;
  let target: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "migrate-replace-"));
    target = join(folder, "a.ts");
    await writeFile(target, "old");
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  const replacerOn = (
    fileSystem: ReplacementFileSystem = NODE_REPLACEMENT_FILE_SYSTEM,
    stopSignals = new ManualStopSignals(),
  ) => new FileReplacer(fileSystem, stopSignals);

  it("replace removes the leftover of a killed run and writes the file", async () => {
    await writeFile(join(folder, TEMPORARY), "leftover");

    await replacerOn().replace(target, "new");

    expect(await readFile(target, "utf8")).toBe("new");
    expect(await readdir(folder)).toEqual(["a.ts"]);
  });

  it("replace removes a link with the temporary name and never writes through it", async () => {
    const other = join(folder, "other.ts");
    await writeFile(other, "other");
    await symlink(other, join(folder, TEMPORARY));

    await replacerOn().replace(target, "new");

    expect(await readFile(other, "utf8")).toBe("other");
    expect(await readFile(target, "utf8")).toBe("new");
    expect(await readdir(folder)).toEqual(["a.ts", "other.ts"]);
  });

  it("replace fails at a folder with the temporary name and leaves it", async () => {
    await mkdir(join(folder, TEMPORARY));

    await expect(replacerOn().replace(target, "new")).rejects.toMatchObject({
      path: join(folder, TEMPORARY),
    });

    expect(await readFile(target, "utf8")).toBe("old");
    expect(await readdir(folder)).toEqual([TEMPORARY, "a.ts"]);
  });

  it("replace on a full disk leaves the old text and no temporary file", async () => {
    await expect(replacerOn(FULL_DISK).replace(target, "new")).rejects.toBe(DISK_FULL);

    expect(await readFile(target, "utf8")).toBe("old");
    expect(await readdir(folder)).toEqual(["a.ts"]);
  });

  it("replace removes the temporary file when a signal stops the process before the rename", async () => {
    const stopSignals = new ManualStopSignals();
    let atStop: string[] = [];
    const stoppedAtRename: ReplacementFileSystem = {
      ...NODE_REPLACEMENT_FILE_SYSTEM,
      rename: async (from, to) => {
        stopSignals.stop();
        atStop = await readdir(folder);
        await NODE_REPLACEMENT_FILE_SYSTEM.rename(from, to);
      },
    };

    await expect(replacerOn(stoppedAtRename, stopSignals).replace(target, "new")).rejects.toThrow(
      "ENOENT",
    );

    expect(atStop).toEqual(["a.ts"]);
    expect(await readFile(target, "utf8")).toBe("old");
  });

  it("replace listens for stop signals once and leaves finished files alone", async () => {
    const stopSignals = new ManualStopSignals();
    const replacer = replacerOn(NODE_REPLACEMENT_FILE_SYSTEM, stopSignals);
    expect(stopSignals.cleanUps).toHaveLength(0);

    await replacer.replace(target, "new");
    await replacer.replace(target, "newer");
    stopSignals.stop();

    expect(stopSignals.cleanUps).toHaveLength(1);
    expect(await readFile(target, "utf8")).toBe("newer");
  });
});
