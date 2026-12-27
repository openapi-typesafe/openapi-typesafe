import { spawnSync } from "node:child_process";
import { chmodSync, rmSync } from "node:fs";
import { basename, delimiter, dirname, join } from "node:path";
import type { Project } from "./decision-changes.js";
import { folderWith } from "./gnu-make.js";
import { printsGenerator } from "./printed-commands.js";

/**
 * What GNU make says about the generator for a Makefile of a recorded project: a dry run of the
 * default goal and of every target, with the project's files, ignored ones too, so included
 * files and the rules that remake them count. Make has three answers (ADR-048, loss policy):
 * - `runs`: a dry run prints a command whose program word is the generator (printed-commands.ts);
 * - `unknown`: no dry run prints it, but one stops with an error (a missing mandatory include,
 *   `No rule to make target`, a crash): make never read the whole file, so it proves nothing;
 * - `does not run`: every dry run ends well and none prints it.
 * With `isEnvironmentSet`, every variable the project's files name holds the generator in the
 * environment, which shows whether a value from outside the files could run it.
 */

export type MakeVerdict = "runs" | "does not run" | "unknown";

export interface MakeQuery {
  readonly make: string;
  readonly project: Project;
  readonly path: string;
  readonly isEnvironmentSet?: boolean;
}

const GENERATOR_COMMAND = "npx openapi-typescript";
const MAKE_TIMEOUT_MS = 10_000;
/** A rule line of `make -p`: a target name, a colon, and no `=` of an assignment after it. */
const RULE_LINE_RE = /^([^#\s%.:][^:=]*?):(?![=:])/;
/** A rule line of the Makefile's own text, for the targets of a file make stops reading. */
const TEXT_RULE_RE = /^([\w./-]+):(?![=:])/gm;
/** `make -p` prints this line before a file that is no target. */
const NOT_A_TARGET = "# Not a target:";
const REFERENCE_RE = /\$[({]([A-Za-z_]\w*)[)}]/g;

interface MakeRun {
  readonly make: string;
  readonly folder: string;
  readonly file: string;
  readonly env: NodeJS.ProcessEnv;
}

/**
 * One run of make. A run that the timeout stops is a failure of its own, never "unknown": the
 * machine, not the Makefile, decided it. A crash of make (a signal of its own, as some
 * recursive fixtures give) is make's answer on the file: it stays "unknown".
 */
function runMake(run: MakeRun, args: readonly string[]) {
  const result = spawnSync(run.make, ["-f", run.file, ...args], {
    cwd: run.folder,
    encoding: "utf8",
    env: run.env,
    timeout: MAKE_TIMEOUT_MS,
  });
  const code = (result.error as NodeJS.ErrnoException | undefined)?.code;
  if (code === TIMED_OUT) {
    throw new Error(`make ${args.join(" ")} on ${run.file} took over ${MAKE_TIMEOUT_MS} ms`);
  }
  return result;
}

const TIMED_OUT = "ETIMEDOUT";

/** The targets of the Makefile: make's database (`make -p`) and the rule lines of its text. */
function targetsOf(run: MakeRun, text: string): string[] {
  const lines = runMake(run, ["-pRrq", ":"]).stdout.split("\n");
  const known = lines.flatMap((line, at) => {
    const names = RULE_LINE_RE.exec(line)?.[1];
    return names === undefined || lines[at - 1]?.startsWith(NOT_A_TARGET) ? [] : names.split(/\s+/);
  });
  const written = [...text.matchAll(TEXT_RULE_RE)].map((match) => match[1] ?? "");
  return [...new Set([...known, ...written].filter(Boolean))];
}

/**
 * The launchers a dry run may start for real: make runs a `$(MAKE)` line even with `-n`, and
 * with the environment set `MAKE` is `npx openapi-typescript`. The real `npx` fetches the
 * package from the registry (about 30 s with a clean home), so the stub that comes first in
 * PATH exits at once: the run never touches the network and takes the same time on every
 * machine. The verdict reads the commands make prints, not what the launcher does.
 */
const LAUNCHER_STUBS = ["npx", "pnpm", "yarn", "bunx"] as const;
const STUB_FOLDER = "bin";
const LAUNCHER_STUB = "#!/bin/sh\nexit 0\n";
const EXECUTABLE_MODE = 0o755;

/** A clean home folder whose `bin` holds the launcher stubs. */
function homeWithStubs(): string {
  const stubs = LAUNCHER_STUBS.map((name) => join(STUB_FOLDER, name));
  const home = folderWith(Object.fromEntries(stubs.map((stub) => [stub, LAUNCHER_STUB])));
  for (const stub of stubs) {
    chmodSync(join(home, stub), EXECUTABLE_MODE);
  }
  return home;
}

/** The environment of a run: clean, so the machine's variables never decide. */
function environmentOf(query: MakeQuery, home: string): NodeJS.ProcessEnv {
  const clean = { PATH: `${join(home, STUB_FOLDER)}${delimiter}${process.env.PATH}`, HOME: home };
  if (query.isEnvironmentSet !== true) {
    return clean;
  }
  const texts = Object.values({ ...query.project.files, ...query.project.unlisted });
  const names = texts.flatMap((text) => [...text.matchAll(REFERENCE_RE)].map((match) => match[1]));
  return { ...Object.fromEntries(names.map((name) => [name, GENERATOR_COMMAND])), ...clean };
}

/** A goal with no recipe, added with `--eval`: its dry run prints only what reading prints. */
const READ_ONLY_GOAL = ".ORACLE_READ_ONLY";
const READ_ONLY_RULE = `--eval=${READ_ONLY_GOAL}: ;`;

/**
 * What make prints while it reads the Makefile (`$(info …)`, `$(warning …)` on stdout), which
 * every dry run prints first and which is no command.
 */
const readOutputOf = (run: MakeRun): string =>
  runMake(run, ["-n", "-s", READ_ONLY_RULE, READ_ONLY_GOAL]).stdout;

/** The verdict of one dry run; `readOutput` is what reading the Makefile printed. */
function goalVerdict(run: MakeRun, goal: readonly string[], readOutput: string): MakeVerdict {
  const result = runMake(run, ["-n", "-s", ...goal]);
  const commands = result.stdout.startsWith(readOutput)
    ? result.stdout.slice(readOutput.length)
    : result.stdout;
  if (printsGenerator(commands)) {
    return "runs";
  }
  return result.status === 0 ? "does not run" : "unknown";
}

/** What make says about the generator for the Makefile at `query.path`. */
export const makeVerdict = (query: MakeQuery): MakeVerdict =>
  withMakeRun(query, (run) => {
    const text = { ...query.project.files, ...query.project.unlisted }[query.path] ?? "";
    const goals = [[], ...targetsOf(run, text).map((goal) => [goal])];
    const readOutput = readOutputOf(run);
    const verdicts = goals.map((goal) => goalVerdict(run, goal, readOutput));
    const ranked: readonly MakeVerdict[] = ["runs", "unknown", "does not run"];
    return ranked.find((verdict) => verdicts.includes(verdict)) ?? "does not run";
  });

/**
 * Whether make crashes on a signal of its own while it reads the Makefile (GNU make 4.4.1 on
 * macOS overflows its stack on a file that includes itself: exit 139). Make answers nothing
 * there, so its "unknown" says nothing of the tool's decision.
 */
export const makeCrashes = (query: MakeQuery): boolean =>
  withMakeRun(query, (run) => {
    const result = runMake(run, ["-n", "-s", READ_ONLY_RULE, READ_ONLY_GOAL]);
    return result.signal !== null;
  });

/** Runs `read` on the project of `query` in a fresh folder, with a clean home folder. */
function withMakeRun<T>(query: MakeQuery, read: (run: MakeRun) => T): T {
  const { project, path } = query;
  const root = folderWith({ ...project.files, ...project.unlisted });
  const home = homeWithStubs();
  const env = environmentOf(query, home);
  const run = { make: query.make, folder: join(root, dirname(path)), file: basename(path), env };
  try {
    return read(run);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}
