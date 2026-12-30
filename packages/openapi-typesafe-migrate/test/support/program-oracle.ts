import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, rmSync } from "node:fs";
import { delimiter, join } from "node:path";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createTypescriptStringScanner } from "../../src/adapters/typescript-parser/source-strings.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";
import { folderWith } from "./gnu-make.js";

/**
 * The oracle of the generators that a program starts itself: the real interpreter runs the file
 * in a folder of its own, where the launchers and the generator are stubs that write the words
 * they get to a log. Nothing is installed and nothing of the network is used.
 */

/** The stubs are shell scripts, which Windows does not start, so tests with real runs skip there. */
export const CAN_START_STUBS = process.platform !== "win32";

const RUN_TIMEOUT_MS = 60_000;
const EXECUTABLE_MODE = 0o755;
const LOG = "runs.log";
const SYSTEM_PATH = ["/usr/bin", "/bin"];
const GENERATORS = ["openapi-typescript", "openapi-typesafe"];
const LAUNCHERS = ["npx", "pnpm", "npm", "bunx"];
const stub = (name: string): string =>
  `#!/bin/sh\n{ printf 'RUN [${name}]'; for word in "$@"; do printf ' [%s]' "$word"; done; ` +
  `echo; } >> "$RUNS_LOG"\n`;

/** The words that each run of a stub got, one line per run; `generators` are the installed ones. */
export function startedRuns(
  interpreter: string,
  path: string,
  text: string,
  generators: readonly string[] = GENERATORS,
): string[] {
  const onPath = [...LAUNCHERS, ...generators];
  const local = generators.map((name) => [`node_modules/.bin/${name}`, stub(name)]);
  const folder = folderWith({ [path]: text, ...Object.fromEntries(local) });
  const bin = folderWith(Object.fromEntries(onPath.map((name) => [name, stub(name)])));
  try {
    const programs = onPath.map((name) => join(bin, name));
    const installed = generators.map((name) => join(folder, "node_modules/.bin", name));
    for (const program of [...programs, ...installed]) {
      chmodSync(program, EXECUTABLE_MODE);
    }
    const log = join(bin, LOG);
    const { status, stderr } = spawnSync(interpreter, [path], {
      cwd: folder,
      encoding: "utf8",
      env: { PATH: [bin, ...SYSTEM_PATH].join(delimiter), RUNS_LOG: log, HOME: bin },
      timeout: RUN_TIMEOUT_MS,
    });
    if (status !== 0) {
      throw new Error(`the program failed: ${stderr}`);
    }
    return existsSync(log) ? readFileSync(log, "utf8").trimEnd().split("\n") : [];
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
}

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } });

/** The files of a project after the migration with the real parsers, and all its steps. */
export async function migratedProjectFiles(sources: Readonly<Record<string, string>>) {
  const files = new InMemoryProjectFiles(sources);
  const migration = await migrateProject(
    {
      files,
      rewriter: new StubCallbackRewriter(),
      scanner: createTypescriptStringScanner(),
      readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
      logger: new RecordingLogger(),
    },
    { version: "1.0.0", isWrite: true },
  );
  const steps = migration.files.flatMap(({ path, manualSteps }) =>
    manualSteps.map((step) => ({ path, step })),
  );
  return { textOf: (path: string) => files.files.get(path) ?? "", steps };
}

/** One file of a project after the migration, and the steps for it. */
export async function migratedProgram(path: string, text: string) {
  const { textOf, steps } = await migratedProjectFiles({ "package.json": MANIFEST, [path]: text });
  return {
    text: textOf(path),
    steps: steps.filter((one) => one.path === path).map(({ step }) => step),
  };
}
