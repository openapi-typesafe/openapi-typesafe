import { composeGeneratorRunNames } from "../domain/compose-image-arguments.js";
import {
  type ContainerRun,
  containerRun,
  imageBuild,
  imageName,
} from "../domain/container-run-calls.js";
import { imageArgumentsReach } from "../domain/image-entrypoint-kinds.js";
import { callerRefusal, withKeptAt } from "../domain/linked-renames.js";
import { appendAll } from "../domain/list-append.js";
import type { ManualStep } from "../domain/migration-findings.js";
import { mayNameGenerator } from "../domain/package-names.js";
import type { ProjectCommand } from "../domain/project-commands.js";
import type { CallerFlags } from "../domain/variable-flag-steps.js";
import { yamlDocumentValues } from "../domain/yaml-alias-classes.js";
import { COMPOSE_FILE } from "../domain/yaml-environments.js";
import type { DocumentReaders, ProjectFiles } from "./ports.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import { baseName, isDockerfileName } from "./project-file-names.js";
import { readingFile } from "./tool-bugs.js";
import { isComposeFile } from "./yaml-file-kinds.js";
import type { YamlReach } from "./yaml-file-reach.js";

/**
 * The places of the project that run an image whose entrypoint runs the generator, with the old
 * flags they pass it (ADR-048, round 20): `docker compose run gen a.yaml -it` for a Compose
 * service that builds such an image, `docker run gen a.yaml -it` for its `image` name or a tag
 * that `docker build -t gen` gives the Dockerfile. Docker appends the words to the entrypoint
 * (image-entrypoint-kinds.ts), so they are the generator's arguments; as with any caller, they
 * are the user's words and keep their place, and the step names the file and line. Only a
 * project whose Dockerfiles name the generator needs them, so the commands are read only then.
 */

/** What the callers are read from. */
export interface ImageRunReading {
  readonly paths: readonly string[];
  readonly files: ProjectFiles;
  readonly readers: DocumentReaders;
  readonly yamlReach: YamlReach;
  readonly commandIndex: () => Promise<ProjectCommandIndex>;
}

const PATH_SEPARATOR = "/";
const EXTENDS_RE = /\bextends\b/;

const folderOf = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf(PATH_SEPARATOR), 0));

async function textOf(path: string, files: ProjectFiles): Promise<string | undefined> {
  const read = await files.read(path);
  return read.kind === "read" ? read.text : undefined;
}

/** The project's Dockerfiles whose image gives the run's words to the generator, with texts. */
async function generatorDockerfiles(reading: ImageRunReading): Promise<Map<string, string>> {
  const { paths, files, yamlReach } = reading;
  const isDockerfile = (path: string) =>
    isDockerfileName(baseName(path)) || yamlReach.dockerfilePaths.has(path);
  const found = new Map<string, string>();
  for (const path of paths.filter(isDockerfile)) {
    const text = await textOf(path, files);
    const isGenerator =
      text !== undefined &&
      mayNameGenerator(text) &&
      readingFile(path, () => imageArgumentsReach(text)) === "generator";
    if (isGenerator) {
      found.set(path, text);
    }
  }
  return found;
}

/** An `ENTRYPOINT` instruction, and a `CMD` one, at the start of a line. */
const ENTRYPOINT_RE = /^[ \t]*ENTRYPOINT\b/i;
const CMD_RE = /^[ \t]*CMD\b/im;
const NEWLINE = "\n";

/**
 * The step at a Dockerfile whose image no run of the project calls (`s-entrypoint`): the image
 * is run elsewhere with words the tool cannot see. A `CMD` gives the run its own words, which
 * the Dockerfile's readers migrate, so such an image gets none.
 */
function unseenRunStep(path: string, text: string): ManualStep[] {
  if (CMD_RE.test(text)) {
    return [];
  }
  const location = entrypointLocation(path, text);
  return [{ kind: "caller-arguments", location, flags: [], edge: "no-visible-caller" }];
}

/**
 * Whether a Compose file or a file it builds from names the generator, or one of its services
 * extends another, whose image the file alone does not show (compose-extended-images.ts).
 */
function namesGeneratorBuild(path: string, text: string, yamlReach: YamlReach): boolean {
  const reads = [...(yamlReach.envFiles.get(path)?.values() ?? [])];
  return (
    mayNameGenerator(text) ||
    EXTENDS_RE.test(text) ||
    reads.some((one) => one.kind === "read" && mayNameGenerator(one.text))
  );
}

/** Whether a project file is a Compose file, by its name or its `services`. */
const isComposePath = (path: string, { yamlReach }: ImageRunReading): boolean =>
  isComposeFile(path) || yamlReach.kinds.get(path)?.hasServices === true;

/** The services and images of the Compose files whose runs reach the generator. */
async function composeRunNames(reading: ImageRunReading): Promise<string[]> {
  const { paths, files, yamlReach } = reading;
  const names: string[] = [];
  for (const path of paths.filter((one) => isComposePath(one, reading))) {
    const text = await textOf(path, files);
    if (text !== undefined && namesGeneratorBuild(path, text, yamlReach)) {
      appendAll(
        names,
        readingFile(path, () => runNamesOf(path, text, reading)),
      );
    }
  }
  return names;
}

/** The services and images of one Compose file whose runs reach the generator. */
function runNamesOf(path: string, text: string, { readers, yamlReach }: ImageRunReading) {
  const parsed = readers.yaml.read(text);
  if (parsed.kind !== "read") {
    return [];
  }
  const values = yamlDocumentValues(parsed.documents, yamlReach.kinds.get(path) ?? COMPOSE_FILE);
  const read = (written: string) => yamlReach.envFiles.get(path)?.get(written);
  return composeGeneratorRunNames(values, read);
}

/**
 * The tags that the project's builds give the Dockerfiles in `dockerfiles`: also those of a
 * build whose options or Dockerfile are not known (container-run-calls.ts), which may build one.
 */
function builtTags(commands: readonly ProjectCommand[], dockerfiles: ReadonlyMap<string, string>) {
  return commands.flatMap(({ values, folder, path }) => {
    const build = readingFile(path, () => imageBuild(values, folder ?? folderOf(path)));
    if (build === undefined) {
      return [];
    }
    const isGenerator =
      build.kind === "unknown"
        ? dockerfiles.size > 0
        : build.dockerfile !== undefined && dockerfiles.has(build.dockerfile);
    return isGenerator ? build.tags : [];
  });
}

/**
 * The run a command makes of one of `names`, or undefined. A run whose image or words are not
 * known may run one of them, so it counts too (round 21).
 */
function generatorRun(command: ProjectCommand, names: ReadonlySet<string>) {
  const run = containerRun(command.values);
  return run === undefined || (run.kind === "run" && !names.has(run.name)) ? undefined : run;
}

/** The step of a run of a generator image: none where it passes known words and no old flag. */
function runStep(command: ProjectCommand, { passed }: ContainerRun): ManualStep[] {
  if (passed.kind === "closed" && passed.items.length === 0) {
    return [];
  }
  const location = `${command.path}:${command.line}`;
  const edge = passed.kind === "open" ? passed.edge : undefined;
  return [{ kind: "caller-arguments", location, flags: passed.items, edge, isImageRun: true }];
}

/**
 * The steps of the places that call bodies of other files by name (an image's runs, a just
 * call's values), by the file that holds each, and the body files that a caller's old flags
 * keep (linked-renames.ts), each with that caller.
 */
export interface RunCallers {
  readonly steps: ReadonlyMap<string, readonly ManualStep[]>;
  readonly kept: ReadonlyMap<string, CallerFlags>;
}

export const NO_RUN_CALLERS: RunCallers = { steps: new Map(), kept: new Map() };

/** Where a Dockerfile's run is made: its last `ENTRYPOINT` line. */
function entrypointLocation(path: string, text: string): string {
  const line = text.split(NEWLINE).findLastIndex((one) => ENTRYPOINT_RE.test(one)) + 1;
  return `${path}:${Math.max(line, 1)}`;
}

/**
 * The runs of generator images, decided with the images as one group: a run that passes old
 * flags keeps every generator Dockerfile's entrypoint (a run is not tied to one image, so one
 * counts for all), and its step names where.
 */
function keptImages(
  steps: ReadonlyMap<string, readonly ManualStep[]>,
  dockerfiles: ReadonlyMap<string, string>,
): RunCallers {
  const refusal = callerRefusal([...steps.values()].flat());
  const [first] = dockerfiles;
  if (refusal === undefined || first === undefined) {
    return { steps, kept: new Map() };
  }
  const keptAt = entrypointLocation(...first);
  const kept = new Map([...dockerfiles.keys()].map((path) => [path, refusal] as const));
  const marked = [...steps].map(
    ([path, found]) => [path, found.map((step) => withKeptAt(step, keptAt))] as const,
  );
  return { steps: new Map(marked), kept };
}

/** The steps of the runs of generator images, by the file that holds each (above). */
export async function imageRunSteps(reading: ImageRunReading): Promise<RunCallers> {
  const dockerfiles = await generatorDockerfiles(reading);
  const composeNames = await composeRunNames(reading);
  if (dockerfiles.size === 0 && composeNames.length === 0) {
    return NO_RUN_CALLERS;
  }
  const { commands } = await reading.commandIndex();
  const names = new Set([...composeNames.map(imageName), ...builtTags(commands, dockerfiles)]);
  const steps = new Map<string, ManualStep[]>();
  const add = (path: string, found: readonly ManualStep[]) =>
    found.length === 0 ? undefined : steps.set(path, [...(steps.get(path) ?? []), ...found]);
  let isRunSeen = false;
  for (const command of commands) {
    const run = readingFile(command.path, () => generatorRun(command, names));
    isRunSeen ||= run !== undefined;
    add(command.path, run === undefined ? [] : runStep(command, run));
  }
  // A Compose file's services run the images it builds: they are visible callers.
  isRunSeen ||= reading.paths.some((path) => isComposePath(path, reading));
  for (const [path, text] of isRunSeen ? [] : dockerfiles) {
    add(path, unseenRunStep(path, text));
  }
  return keptImages(steps, dockerfiles);
}
