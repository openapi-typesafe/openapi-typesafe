import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";
import type { Skipper } from "./bash-oracle.js";

/**
 * GNU make for the parity tests: the binary to compare with, a dry run of a Makefile in a
 * folder of its own, and the tool's migration of the same project. Without GNU make 4 or later
 * (macOS ships 3.81) the parity tests are skipped and print why; `GNU_MAKE` names another binary.
 * A make on Windows is no oracle: it starts programs without the POSIX shell and the stubs with a
 * `#!` line that the tests need, so what it runs says nothing about a project's Makefile.
 */

const MAKE_TIMEOUT_MS = 5000;
const EXECUTABLE_MODE = 0o755;
const WINDOWS = "win32";
const GNU_MAKE_4_RE = /^GNU Make [4-9]/;
const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });

/** The GNU make 4 binary to compare with, or undefined when there is none. */
function gnuMake(): string | undefined {
  if (process.platform === WINDOWS) {
    return undefined;
  }
  const binary = process.env.GNU_MAKE ?? "make";
  const version = spawnSync(binary, ["--version"], { encoding: "utf8" });
  return version.status === 0 && GNU_MAKE_4_RE.test(version.stdout) ? binary : undefined;
}

export const MAKE = gnuMake();

// A skip must be seen: a run without GNU make 4 checks none of the cases, and says so when a test
// needs it (a command line that names its own make prints nothing). The CI job that builds the
// pinned oracles (REQUIRE_SHELL_ORACLES=1) fails instead.
const MISSING_MAKE =
  `no GNU make oracle: "${process.env.GNU_MAKE ?? "make"}" is not GNU make 4 or later on a POSIX system. ` +
  "Set GNU_MAKE to the path of one to run it.";
if (MAKE === undefined && process.env.REQUIRE_SHELL_ORACLES === "1") {
  throw new Error(MISSING_MAKE);
}
let isMissingTold = false;

/** The GNU make oracle, or a skip of the test that says why there is none (printed once). */
export function makeFor(context: Skipper): string {
  if (MAKE === undefined && !isMissingTold) {
    isMissingTold = true;
    process.stderr.write(`${MISSING_MAKE}\n`);
  }
  return MAKE ?? context.skip(MISSING_MAKE);
}

/** A dry run: the project's files, the home folder's, and the target make builds. */
export interface DryRun {
  readonly files: Readonly<Record<string, string>>;
  readonly home?: Readonly<Record<string, string>>;
  readonly goal: string;
  /** More programs that a real run (`makeArguments`) starts as stubs, to keep it fast. */
  readonly stubs?: readonly string[];
  /** Variables of the environment that a real run (`makeArguments`) adds to its own. */
  readonly environment?: Readonly<Record<string, string>>;
}

/** A new folder that holds `files`; the caller removes it. */
export function folderWith(files: Readonly<Record<string, string>>): string {
  const folder = mkdtempSync(join(tmpdir(), "make-parity-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
  return folder;
}

/** What `make -n -s` prints for a project, run in a folder that is removed after. */
export function makeDryRun(binary: string, run: DryRun): SpawnSyncReturns<string> {
  const folder = folderWith(run.files);
  const home = folderWith(run.home ?? {});
  try {
    return spawnSync(binary, ["-n", "-s", run.goal], {
      cwd: folder,
      encoding: "utf8",
      env: { ...process.env, HOME: home },
      timeout: MAKE_TIMEOUT_MS,
    });
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}

/**
 * Links `bash` and `sh` in a stub folder to the oracle bash, when one is given: a nested
 * `bash gen.sh` found /bin/bash 3.2 through PATH otherwise, so bash 5 features were judged by
 * the wrong shell.
 */
export function linkShells(folder: string, bash: string | undefined): void {
  if (bash === undefined) {
    return;
  }
  for (const name of ["bash", "sh"]) {
    symlinkSync(bash, join(folder, name));
  }
}

/** The programs a real run may start; each stub prints its name and arguments, one per bracket. */
const ARGV_STUBS = ["npx", "openapi-typescript", "openapi-typesafe"];
const argvStub = (name: string): string =>
  `#!/bin/sh\nprintf "RUN ${name}"; for a in "$@"; do printf " [%s]" "$a"; done; echo\n`;

/**
 * What a real run of make prints for a project whose programs are stubs that print their
 * arguments (`RUN npx [openapi-typescript] [a.yaml] [-it]`): the arguments the generator gets
 * after the shell has read the line, not only the line make prints. `BASH5` is the shell when
 * set. The folders are removed after.
 */
export function makeArguments(binary: string, run: DryRun): SpawnSyncReturns<string> {
  const folder = folderWith(run.files);
  const names = [...ARGV_STUBS, ...(run.stubs ?? [])];
  const stubs = folderWith(Object.fromEntries(names.map((name) => [name, argvStub(name)])));
  for (const name of names) {
    chmodSync(join(stubs, name), EXECUTABLE_MODE);
  }
  linkShells(stubs, process.env.BASH5);
  const shell = process.env.BASH5 === undefined ? [] : [`SHELL=${process.env.BASH5}`];
  try {
    return spawnSync(binary, ["-s", ...shell, run.goal], {
      cwd: folder,
      encoding: "utf8",
      input: "",
      env: {
        ...process.env,
        ...run.environment,
        PATH: `${stubs}${delimiter}${process.env.PATH ?? ""}`,
      },
      timeout: MAKE_TIMEOUT_MS,
    });
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(stubs, { recursive: true, force: true });
  }
}

/** A project of `files` and the generator in its manifest, migrated with writing. */
export async function migratedMakefile(
  files: Readonly<Record<string, string>>,
  unlisted: Readonly<Record<string, string>>,
) {
  const project = new InMemoryProjectFiles(
    { "package.json": MANIFEST, ...files },
    [],
    {},
    unlisted,
  );
  const migration = await migrateProject(
    {
      files: project,
      rewriter: new StubCallbackRewriter(),
      scanner: new QuotedStringScanner(),
      readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
      logger: new RecordingLogger(),
    },
    { version: "1.0.0", isWrite: true },
  );
  const report = migration.files.find(({ path }) => path === "Makefile");
  return {
    text: project.files.get("Makefile") ?? "",
    /** Every file of the project after the migration. */
    files: Object.fromEntries(project.files) as Record<string, string>,
    steps: report?.manualSteps ?? [],
    changes: report?.changes ?? [],
    /** The steps of every file of the project. */
    allSteps: migration.files.flatMap(({ manualSteps }) => manualSteps),
  };
}
