import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { folderWith } from "../support/gnu-make.js";
import { NPM_FOLDER_COMMANDS } from "../support/npm-folder-cases.js";
import { CAN_START_STUBS } from "../support/program-oracle.js";

/** The real npm runs the program of the folder that `--prefix` names; it installs nothing. */

const STUB = "gen-stub";
const EXECUTABLE_MODE = 0o755;
const RUN_TIMEOUT_MS = 60_000;
const manifest = (fields: object): string => JSON.stringify({ version: "1.0.0", ...fields });

/** Puts a program that prints its folder's label into the `node_modules` of a folder. */
function installStub(folder: string, label: string): void {
  const paths = [join(folder, "node_modules", STUB), join(folder, "node_modules", ".bin")];
  for (const path of paths) {
    mkdirSync(path, { recursive: true });
  }
  const text = `#!/usr/bin/env node\nconsole.log("${label}", ...process.argv.slice(2));\n`;
  const files = [join(paths[0] as string, "cli.js"), join(paths[1] as string, STUB)];
  for (const path of files) {
    writeFileSync(path, text);
    chmodSync(path, EXECUTABLE_MODE);
  }
  const bin = manifest({ name: STUB, bin: "cli.js" });
  writeFileSync(join(folder, "node_modules", STUB, "package.json"), bin);
  const project = manifest({ name: label, dependencies: { [STUB]: "1.0.0" } });
  writeFileSync(join(folder, "package.json"), project);
}

describe("npm with a folder option", () => {
  let root = "";
  beforeAll(() => {
    root = folderWith({});
    mkdirSync(join(root, "web"));
    installStub(root, "root");
    installStub(join(root, "web"), "web");
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it.skipIf(!CAN_START_STUBS).each(NPM_FOLDER_COMMANDS)(
    "npm runs the program of the folder: %s",
    (command) => {
      const { stdout } = spawnSync("sh", ["-c", command.replace("{name}", STUB)], {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          npm_config_offline: "true",
          npm_config_cache: join(root, "cache"),
          npm_config_update_notifier: "false",
        },
        timeout: RUN_TIMEOUT_MS,
      });

      expect(stdout.trim()).toMatch(/^web a\.yaml/);
    },
  );
});
