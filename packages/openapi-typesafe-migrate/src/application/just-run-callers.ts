import { justCommandLineValues } from "../domain/just-command-line-values.js";
import type { ManualStep } from "../domain/migration-findings.js";
import { mayNameGenerator } from "../domain/package-names.js";
import type { ProjectCommand } from "../domain/project-commands.js";
import { passedFlags, splitFields } from "../domain/shell-policy/caller-arguments.js";
import type { ProjectFiles } from "./ports.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import { baseName, JUSTFILE_NAMES } from "./project-file-names.js";
import { readingFile } from "./tool-bugs.js";

/**
 * The places of the project that run `just` with values on its command line (round 24):
 * `"gen": "just f=-it gen"`, `just --set f -it gen`. A justfile variable that a recipe pastes
 * after the generator then holds the call's words, so the call's old flags reach the generator
 * there (just-command-line-values.ts). As with any caller, they keep their place: the call gets
 * a step that names its file, line and old flags, or one that says its words are not seen. Only
 * a project whose justfile names the generator needs them, so the commands are read only then.
 */

/** What the just calls are read from. */
export interface JustRunReading {
  readonly paths: readonly string[];
  readonly files: ProjectFiles;
  readonly commandIndex: () => Promise<ProjectCommandIndex>;
}

/** Whether a justfile of the project names the generator. */
async function hasGeneratorJustfile({ paths, files }: JustRunReading): Promise<boolean> {
  for (const path of paths.filter((one) => JUSTFILE_NAMES.has(baseName(one)))) {
    const read = await files.read(path);
    if (read.kind === "read" && mayNameGenerator(read.text)) {
      return true;
    }
  }
  return false;
}

/** The step of a command whose just call sets values that pass old flags, or unseen words. */
function justRunStep(command: ProjectCommand): ManualStep[] {
  const values = justCommandLineValues(command.values);
  if (values === undefined || values.length === 0) {
    return [];
  }
  const passed = passedFlags(splitFields(values));
  const flags = passed.items;
  if (passed.kind === "closed" && flags.length === 0) {
    return [];
  }
  const location = `${command.path}:${command.line}`;
  return [{ kind: "caller-arguments", location, flags, isCommandLineValue: true }];
}

/** The steps of the just calls that set values (above), by the file that holds each. */
export async function justRunSteps(
  reading: JustRunReading,
): Promise<ReadonlyMap<string, readonly ManualStep[]>> {
  if (!(await hasGeneratorJustfile(reading))) {
    return new Map();
  }
  const { commands } = await reading.commandIndex();
  const steps = new Map<string, ManualStep[]>();
  for (const command of commands) {
    for (const step of readingFile(command.path, () => justRunStep(command))) {
      steps.set(command.path, [...(steps.get(command.path) ?? []), step]);
    }
  }
  return steps;
}
