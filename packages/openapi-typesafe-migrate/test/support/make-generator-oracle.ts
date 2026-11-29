import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Project } from "./decision-changes.js";
import { folderWith } from "./gnu-make.js";

/**
 * Whether GNU make runs the generator for a Makefile of a recorded project: a dry run of the
 * default goal and of every target make knows, with the project's files, ignored ones too, so
 * included files and the rules that remake them count. A decision of rc.16 that make does not
 * confirm was a false positive (ADR-048, loss policy).
 */

const GENERATOR_RE = /openapi-typescript/;
const MAKE_TIMEOUT_MS = 10_000;
/** A rule line of `make -p`: a target name, a colon, and no `=` of an assignment after it. */
const RULE_LINE_RE = /^([^#\s%.:][^:=]*?):(?![=:])/;
/** `make -p` prints this line before a file that is no target. */
const NOT_A_TARGET = "# Not a target:";

interface MakeRun {
  readonly make: string;
  readonly folder: string;
  readonly file: string;
  readonly env: NodeJS.ProcessEnv;
}

const runMake = (run: MakeRun, args: readonly string[]) =>
  spawnSync(run.make, ["-f", run.file, ...args], {
    cwd: run.folder,
    encoding: "utf8",
    env: run.env,
    timeout: MAKE_TIMEOUT_MS,
  });

/** The targets make knows after reading the Makefile, from its database (`make -p`). */
function targetsOf(run: MakeRun): string[] {
  const lines = runMake(run, ["-pRrq", ":"]).stdout.split("\n");
  const targets = lines.flatMap((line, at) => {
    const names = RULE_LINE_RE.exec(line)?.[1];
    return names === undefined || lines[at - 1]?.startsWith(NOT_A_TARGET) ? [] : names.split(/\s+/);
  });
  return [...new Set(targets.filter(Boolean))];
}

/** Whether a dry run of any goal of the Makefile at `path` prints the generator. */
export function doesMakeRunGenerator(make: string, project: Project, path: string): boolean {
  const root = folderWith({ ...project.files, ...project.unlisted });
  const home = folderWith({});
  // A clean environment: a variable of the machine running the test must not decide.
  const env = { PATH: process.env.PATH, HOME: home };
  const run = { make, folder: join(root, dirname(path)), file: basename(path), env };
  try {
    return [[], ...targetsOf(run).map((goal) => [goal])].some((goal) =>
      GENERATOR_RE.test(runMake(run, ["-n", "-s", ...goal]).stdout),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}
