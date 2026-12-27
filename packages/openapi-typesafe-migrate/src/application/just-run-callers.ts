import { justCommandLineValues, type PassesArguments } from "../domain/just-command-line-values.js";
import { justRecipes } from "../domain/just-passing-recipes.js";
import { callerRefusal, withKeptAt } from "../domain/linked-renames.js";
import type { ManualStep } from "../domain/migration-findings.js";
import { mayNameGenerator } from "../domain/package-names.js";
import type { ProjectCommand } from "../domain/project-commands.js";
import { passedFlags, splitFields } from "../domain/shell-policy/caller-arguments.js";
import { NO_RUN_CALLERS, type RunCallers } from "./image-run-callers.js";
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

/** The justfiles of the project that name the generator. */
async function generatorJustfiles({ paths, files }: JustRunReading): Promise<string[]> {
  const found: string[] = [];
  for (const path of paths.filter((one) => JUSTFILE_NAMES.has(baseName(one)))) {
    const read = await files.read(path);
    if (read.kind === "read" && mayNameGenerator(read.text)) {
      found.push(path);
    }
  }
  return found;
}

/**
 * Whether a recipe that a call names passes its arguments on, read from every justfile of the
 * project (just-passing-recipes.ts). A name that no justfile defines (a module, a file the tool
 * cannot read) passes them: the step stays (fail closed).
 */
async function passingRecipes({ paths, files }: JustRunReading): Promise<PassesArguments> {
  const names = new Set<string>();
  const passing = new Set<string>();
  for (const path of paths.filter((one) => JUSTFILE_NAMES.has(baseName(one)))) {
    const read = await files.read(path);
    const recipes = read.kind === "read" ? justRecipes(read.text) : undefined;
    for (const name of recipes?.names ?? []) {
      names.add(name);
    }
    for (const name of recipes?.passing ?? []) {
      passing.add(name);
    }
  }
  return (recipe) => passing.has(recipe) || !names.has(recipe);
}

/** The step of a command whose just call sets values that pass old flags, or unseen words. */
function justRunStep(command: ProjectCommand, passesArguments: PassesArguments): ManualStep[] {
  const values = justCommandLineValues(command.values, passesArguments);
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

/**
 * The steps of the just calls that set values (above), by the file that holds each, decided
 * with the justfiles as one group: a call that sets old flags keeps the lines of every generator
 * justfile that paste a value (a call is not tied to one justfile, so one counts for all).
 */
export async function justRunSteps(reading: JustRunReading): Promise<RunCallers> {
  const justfiles = await generatorJustfiles(reading);
  if (justfiles.length === 0) {
    return NO_RUN_CALLERS;
  }
  const { commands } = await reading.commandIndex();
  const passesArguments = await passingRecipes(reading);
  const steps = new Map<string, ManualStep[]>();
  for (const command of commands) {
    for (const step of readingFile(command.path, () => justRunStep(command, passesArguments))) {
      steps.set(command.path, [...(steps.get(command.path) ?? []), step]);
    }
  }
  const refusal = callerRefusal([...steps.values()].flat());
  if (refusal === undefined) {
    return { steps, kept: new Map() };
  }
  const keptAt = justfiles[0] as string;
  const marked = [...steps].map(
    ([path, found]) => [path, found.map((step) => withKeptAt(step, keptAt))] as const,
  );
  const kept = new Map(justfiles.map((path) => [path, refusal] as const));
  return { steps: new Map(marked), kept };
}
