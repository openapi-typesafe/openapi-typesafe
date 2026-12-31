import { execFileSync } from "node:child_process";
import { access, mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GitProcess } from "../../src/adapters/git-file-list/git-process.js";
import { createRealGitFileList } from "./real-git.js";

/** The uncommitted files of a folder, with the real git. */
describe("HardenedGitFileList uncommittedFiles", () => {
  let root: string;
  const log = () => join(root, "run.jsonl");
  const counted = (count: number) => ({ kind: "counted", count });
  const files = () => createRealGitFileList(root);

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "migrate-status-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function put(path: string, text: string): Promise<void> {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), text);
  }

  const git = (...gitArguments: string[]): void => {
    const author = ["-c", "user.name=test", "-c", "user.email=test@example.com"];
    execFileSync("git", [...author, ...gitArguments], { cwd: root, stdio: "ignore" });
  };

  async function commit(paths: Readonly<Record<string, string>>): Promise<void> {
    git("init", "--quiet");
    for (const [path, text] of Object.entries(paths)) {
      await put(path, text);
    }
    git("add", "--all");
    git("commit", "--quiet", "--message", "x");
  }

  it("uncommittedFiles counts changed, staged, deleted and untracked files", async () => {
    await commit({ "a.ts": "a", "b.ts": "b", "c.ts": "c", ".gitignore": "ignored.ts" });
    await put("a.ts", "changed");
    await put("b.ts", "staged");
    git("add", "b.ts");
    await rm(join(root, "c.ts"));
    await put("new/d.ts", "");
    await put("new/e.ts", "");
    await put("ignored.ts", "");

    expect(await files().uncommittedFiles(root, log())).toEqual(counted(5));
  });

  it("uncommittedFiles counts none in a clean tree, in no repository, or for its log", async () => {
    expect(await files().uncommittedFiles(root, log())).toEqual(counted(0));

    await commit({ "a.ts": "a" });
    await put("run.jsonl", "{}");

    expect(await files().uncommittedFiles(root, log())).toEqual(counted(0));
  });

  it("uncommittedFiles counts only the files of the folder", async () => {
    await commit({ "a.ts": "a", "packages/a/b.ts": "b" });
    await put("a.ts", "changed");
    const folder = join(root, "packages/a");

    expect(await files().uncommittedFiles(folder, log())).toEqual(counted(0));
  });

  it("uncommittedFiles runs no filter and no hook that the repository names", async () => {
    await commit({ "a.txt": "a", ".gitattributes": "*.txt filter=x=y" });
    const mark = join(root, ".git", "mark");
    const command = `touch '${mark}'; cat`;
    git("config", "filter.x=y.clean", command);
    git("config", "filter.x=y.process", command);
    git("config", "filter.x=y.required", "true");
    await mkdir(join(root, ".git/hooks"), { recursive: true });
    const hook = `#!/bin/sh\ntouch '${mark}'\n`;
    await writeFile(join(root, ".git/hooks/post-index-change"), hook, { mode: 0o755 });
    await utimes(join(root, "a.txt"), new Date(0), new Date(0));

    expect(await files().uncommittedFiles(root, log())).toEqual(counted(0));
    await expect(access(mark)).rejects.toThrow("ENOENT");
  });

  it.each(["config", "status"])("uncommittedFiles gives why git %s failed", async (command) => {
    await commit({ "a.ts": "a" });
    const failing: GitProcess = ({ gitArguments }) =>
      Promise.resolve(
        gitArguments.includes(command)
          ? { kind: "exited", exitCode: 128, output: "", errors: "fatal: bad index" }
          : { kind: "exited", exitCode: 0, output: "", errors: "" },
      );
    const gone: GitProcess = ({ gitArguments }) =>
      Promise.resolve(
        gitArguments.includes(command)
          ? { kind: "failed", reason: "spawn git ENOENT" }
          : { kind: "exited", exitCode: 0, output: "", errors: "" },
      );

    const failed = createRealGitFileList(root, process.env, failing);
    const missing = createRealGitFileList(root, process.env, gone);

    expect(await failed.uncommittedFiles(root, log())).toEqual({
      kind: "unavailable",
      reason: "fatal: bad index",
    });
    expect(await missing.uncommittedFiles(root, log())).toEqual({
      kind: "unavailable",
      reason: "spawn git ENOENT",
    });
  });

  it("uncommittedFiles keeps the settings the environment gives git", async () => {
    await commit({ "a.ts": "a" });
    git("config", "filter.x.clean", "false");
    await put("name.ts", "");
    const environment = {
      ...process.env,
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "core.excludesFile",
      GIT_CONFIG_VALUE_0: join(root, ".git", "excluded"),
    };
    await writeFile(join(root, ".git", "excluded"), "name.ts\n");

    const list = createRealGitFileList(root, environment);

    expect(await list.uncommittedFiles(root, log())).toEqual(counted(0));
  });
});
