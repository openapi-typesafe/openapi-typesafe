import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FileReplacer,
  NODE_REPLACEMENT_FILE_SYSTEM,
  type ReplacementFileSystem,
} from "../../src/adapters/node-project-files/file-replacement.js";
import { TemporaryNames } from "../../src/adapters/node-project-files/temporary-names.js";
import {
  fixedRunIdentity,
  GONE_PID,
  RUNNING_PID,
  STARTED_AT,
  temporaryNameOf,
} from "../fakes/fixed-run-identity.js";
import { ManualStopSignals } from "../fakes/manual-stop-signals.js";

const LEFTOVER = temporaryNameOf(GONE_PID);
/** A call that the file system refuses with a code. */
const refusing = (code: string) => (): Promise<never> =>
  Promise.reject(Object.assign(new Error(code), { code }));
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
    run = "own",
  ) => new FileReplacer(fileSystem, stopSignals, new TemporaryNames(fixedRunIdentity({ run })));

  it("replace removes the leftovers of finished runs, once for a folder", async () => {
    await writeFile(join(folder, LEFTOVER), "leftover");
    const replacer = replacerOn();

    expect(await replacer.replace(target, "new")).toEqual({ linkCount: 1, unsureFiles: [] });
    expect(await readFile(target, "utf8")).toBe("new");
    expect(await readdir(folder)).toEqual(["a.ts"]);

    await writeFile(join(folder, LEFTOVER), "leftover");
    await replacer.replace(target, "newer");
    expect(await readdir(folder)).toEqual([LEFTOVER, "a.ts"]);
  });

  it.each([
    ["a run that may go on", temporaryNameOf(RUNNING_PID)],
    ["another host", temporaryNameOf(GONE_PID, { host: "ffffff" })],
    ["an older version", ".a.ts.openapi-typesafe-migrate.tmp"],
  ])("replace leaves and names the temporary file of %s, and writes", async (_, name) => {
    await writeFile(join(folder, name), "theirs");

    const { unsureFiles } = await replacerOn().replace(target, "new");

    expect(unsureFiles).toEqual([join(folder, name)]);
    expect(await readFile(join(folder, name), "utf8")).toBe("theirs");
    expect(await readFile(target, "utf8")).toBe("new");
  });

  it("replace leaves a link and a folder with the name of a leftover", async () => {
    const link = temporaryNameOf(GONE_PID, { startedAt: STARTED_AT + 1 });
    await writeFile(join(folder, "other.ts"), "other");
    await symlink(join(folder, "other.ts"), join(folder, link));
    await mkdir(join(folder, LEFTOVER));

    const { unsureFiles } = await replacerOn().replace(target, "new");

    expect([...unsureFiles].sort()).toEqual([join(folder, LEFTOVER), join(folder, link)].sort());
    expect(await readFile(join(folder, "other.ts"), "utf8")).toBe("other");
    expect(await readFile(target, "utf8")).toBe("new");
  });

  it("replace writes where the folder may not be listed", async () => {
    await writeFile(join(folder, LEFTOVER), "leftover");
    const closed = { ...NODE_REPLACEMENT_FILE_SYSTEM, readdir: refusing("EACCES") };

    expect(await replacerOn(closed).replace(target, "new")).toEqual({
      linkCount: 1,
      unsureFiles: [],
    });
    expect(await readFile(target, "utf8")).toBe("new");
  });

  it("replace names a leftover that it may not remove", async () => {
    await writeFile(join(folder, LEFTOVER), "leftover");
    const held = { ...NODE_REPLACEMENT_FILE_SYSTEM, unlink: refusing("EPERM") };

    const { unsureFiles } = await replacerOn(held).replace(target, "new");

    expect(unsureFiles).toEqual([join(folder, LEFTOVER)]);
  });

  it("replace goes on where another run removed the leftover first", async () => {
    await writeFile(join(folder, LEFTOVER), "leftover");
    const raced = { ...NODE_REPLACEMENT_FILE_SYSTEM, unlink: refusing("ENOENT") };

    expect((await replacerOn(raced).replace(target, "new")).unsureFiles).toEqual([]);
  });

  it.each(["readdir", "unlink"] as const)(
    "replace passes on an error of the disk at %s",
    async (call) => {
      await writeFile(join(folder, LEFTOVER), "leftover");
      const broken = { ...NODE_REPLACEMENT_FILE_SYSTEM, [call]: refusing("EIO") };

      await expect(replacerOn(broken).replace(target, "new")).rejects.toMatchObject({
        code: "EIO",
      });
      expect(await readFile(target, "utf8")).toBe("old");
    },
  );

  it("replace of two runs at once never touches the other's temporary file", async () => {
    const first = replacerOn(
      {
        ...NODE_REPLACEMENT_FILE_SYSTEM,
        rename: async (from, to) => {
          // The other run fails on a full disk while this one is about to rename.
          await expect(second.replace(target, "new")).rejects.toBe(DISK_FULL);
          await NODE_REPLACEMENT_FILE_SYSTEM.rename(from, to);
        },
      },
      new ManualStopSignals(),
      "first",
    );
    const second = replacerOn(FULL_DISK, new ManualStopSignals(), "second");

    await first.replace(target, "new");

    expect(await readFile(target, "utf8")).toBe("new");
    expect(await readdir(folder)).toEqual(["a.ts"]);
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
