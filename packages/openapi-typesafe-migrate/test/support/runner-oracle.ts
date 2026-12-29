import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { FLAG_RENAMES, MIGRATED_GENERATOR_COMMAND } from "../../src/domain/package-names.js";
import { folderWith, linkShells } from "./gnu-make.js";
import type { RunnerProject } from "./runner-projects.js";

/**
 * The oracle of the call graph's fuzz (runner-projects.ts): real bash, npm and just run `ci.sh` of
 * a project in a folder of its own, where `npx` is a stub that prints the words it gets. npm runs
 * offline, with a home of its own, and nothing is installed.
 */

/** The real programs a run starts. */
export interface RunnerPrograms {
  readonly bash: string;
  readonly just: string | undefined;
}

const RUN_TIMEOUT_MS = 60_000;
const EXECUTABLE_MODE = 0o755;
const SYSTEM_PATH = ["/usr/bin", "/bin"];
const NPM = "npm";
/** The stub prints each word between brackets, after a line start of its own. */
const LAUNCHER = `printf 'RUN'; for word in "$@"; do printf ' [%s]' "$word"; done; echo`;
const RUN_LINE = "RUN ";

/** The npm of this machine, by its path. */
function npmPath(): string {
  const folders = (process.env.PATH ?? "").split(delimiter);
  const found = folders.map((folder) => join(folder, NPM)).find((path) => existsSync(path));
  if (found === undefined) {
    throw new Error("the runner fuzz needs npm on the PATH");
  }
  return found;
}

/** Fills the PATH folder of a run: the stub launcher and the real runners. */
function writePrograms(folder: string, { bash, just }: RunnerPrograms): void {
  const stubs = { npx: LAUNCHER, [NPM]: `exec "${npmPath()}" "$@"` };
  for (const [name, body] of Object.entries(stubs)) {
    const path = join(folder, name);
    writeFileSync(path, `#!${bash}\n${body}\n`);
    chmodSync(path, EXECUTABLE_MODE);
  }
  linkShells(folder, bash);
  symlinkSync(process.execPath, join(folder, "node"));
  if (just !== undefined) {
    symlinkSync(just, join(folder, "just"));
  }
}

/** The words the generator gets in each run of a project, one line per run. */
export function generatorRuns(project: RunnerProject, programs: RunnerPrograms): string[] {
  const folder = folderWith(project);
  const bin = folderWith({});
  try {
    writePrograms(bin, programs);
    const { stdout } = spawnSync(programs.bash, ["ci.sh"], {
      cwd: folder,
      encoding: "utf8",
      env: {
        PATH: [bin, ...SYSTEM_PATH].join(delimiter),
        HOME: bin,
        npm_config_offline: "true",
        npm_config_script_shell: programs.bash,
        npm_config_update_notifier: "false",
      },
      timeout: RUN_TIMEOUT_MS,
    });
    return stdout.split("\n").filter((line) => line.startsWith(RUN_LINE));
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
}

const holdsWord = (run: string, words: Iterable<string>): boolean =>
  [...words].some((word) => run.includes(`[${word}]`) || run.includes(`[${word}=`));

/** Whether the generator of a run gets an old flag. */
export const getsOldFlag = (run: string): boolean => holdsWord(run, FLAG_RENAMES.keys());

const runsNewGenerator = (run: string): boolean => run.includes(`[${MIGRATED_GENERATOR_COMMAND}]`);

/** Whether a run mixes the names: the new generator with an old flag, or the old with a new. */
export const isMixedRun = (run: string): boolean =>
  runsNewGenerator(run) ? getsOldFlag(run) : holdsWord(run, FLAG_RENAMES.values());

const RENAMED_WORDS = [
  ...FLAG_RENAMES,
  ["openapi-typescript", MIGRATED_GENERATOR_COMMAND],
] as const;

/** A run with every old name read as its new one: a migration changes nothing else. */
export const withNewNames = (run: string): string =>
  RENAMED_WORDS.reduce(
    (text, [old, renamed]) =>
      text.replaceAll(`[${old}]`, `[${renamed}]`).replaceAll(`[${old}=`, `[${renamed}=`),
    run,
  );
