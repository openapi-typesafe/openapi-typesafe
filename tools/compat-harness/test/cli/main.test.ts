import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { encodeJson } from "../../src/application/codecs.ts";
import { comparisonResultsPath } from "../../src/application/layout.ts";
import { ComparisonStatus } from "../../src/domain/run-result.ts";
import { useTemporaryDirectory } from "../adapters/temporary-directory.ts";

const MAIN = fileURLToPath(new URL("../../src/cli/main.ts", import.meta.url));
/** Exit codes of `main`: findings and errors differ, so scripts accept only findings. */
const FINDINGS_EXIT_CODE = 1;
const ERROR_EXIT_CODE = 2;

const createDirectory = useTemporaryDirectory();

/** Run the harness CLI as the scripts do, with its cache and logs in a fresh directory. */
async function runHarness(argv: readonly string[], cacheFiles: Record<string, string> = {}) {
  const directory = await createDirectory();
  for (const [path, content] of Object.entries(cacheFiles)) {
    await mkdir(join(directory, path, ".."), { recursive: true });
    await writeFile(join(directory, path), content);
  }
  const options = ["--cache-dir", directory, "--log-dir", join(directory, "logs")];
  return spawnSync(process.execPath, [MAIN, ...argv, ...options], { encoding: "utf8" });
}

const GATE = ["gate", "--golden", "fork-base", "--candidate", "current"];

describe("main", () => {
  it("main with a command that stops with an error exits with 2", async () => {
    const run = await runHarness(GATE);

    expect(run.stderr).toContain("STORED_FILE_INVALID");
    expect(run.status).toBe(ERROR_EXIT_CODE);
  });

  it("main with invalid arguments exits with 2", async () => {
    const run = await runHarness(["no-such-command"]);

    expect(run.status).toBe(ERROR_EXIT_CODE);
  });

  it("main with a command that finds problems exits with 1", async () => {
    const different = {
      entryId: "e",
      optionSetId: "default",
      status: ComparisonStatus.Different,
      firstDifferentLine: 1,
      differentLineCount: 1,
      differentTypeNames: [],
    };
    const path = comparisonResultsPath("fork-base", "current");

    const run = await runHarness(GATE, { [path]: encodeJson([different]) });

    expect(run.status).toBe(FINDINGS_EXIT_CODE);
  });
});
