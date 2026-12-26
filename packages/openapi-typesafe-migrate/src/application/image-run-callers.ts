import { composeGeneratorRunNames } from "../domain/compose-image-arguments.js";
import { containerRun, imageBuild, imageName } from "../domain/container-run-calls.js";
import { imageArgumentsReach } from "../domain/image-entrypoint-kinds.js";
import type { ManualStep } from "../domain/migration-findings.js";
import { mayNameGenerator } from "../domain/package-names.js";
import type { ProjectCommand } from "../domain/project-commands.js";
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

/** The project's Dockerfiles whose image gives the run's words to the generator. */
async function generatorDockerfiles(reading: ImageRunReading): Promise<Set<string>> {
  const { paths, files, yamlReach } = reading;
  const isDockerfile = (path: string) =>
    isDockerfileName(baseName(path)) || yamlReach.dockerfilePaths.has(path);
  const found = new Set<string>();
  for (const path of paths.filter(isDockerfile)) {
    const text = await textOf(path, files);
    const isGenerator =
      text !== undefined &&
      mayNameGenerator(text) &&
      readingFile(path, () => imageArgumentsReach(text)) === "generator";
    if (isGenerator) {
      found.add(path);
    }
  }
  return found;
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

/** The services and images of the Compose files whose runs reach the generator. */
async function composeRunNames(reading: ImageRunReading): Promise<string[]> {
  const { paths, files, yamlReach } = reading;
  const isCompose = (path: string) =>
    isComposeFile(path) || yamlReach.kinds.get(path)?.hasServices === true;
  const names: string[] = [];
  for (const path of paths.filter(isCompose)) {
    const text = await textOf(path, files);
    if (text !== undefined && namesGeneratorBuild(path, text, yamlReach)) {
      names.push(...readingFile(path, () => runNamesOf(path, text, reading)));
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
function builtTags(commands: readonly ProjectCommand[], dockerfiles: ReadonlySet<string>) {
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
 * The step of a command that runs one of `names`, or none. A run whose image or words are not
 * known may run one of them, so it gets a step too (round 21).
 */
function runStep(command: ProjectCommand, names: ReadonlySet<string>): ManualStep[] {
  const run = containerRun(command.values);
  if (run === undefined || (run.kind === "run" && !names.has(run.name))) {
    return [];
  }
  const { flags, isKnown } = run.passed;
  const location = `${command.path}:${command.line}`;
  const step = { kind: "caller-arguments", location, flags, isImageRun: true } as const;
  return isKnown && flags.length === 0 ? [] : [step];
}

/** The steps of the runs of generator images, by the file that holds each (above). */
export async function imageRunSteps(
  reading: ImageRunReading,
): Promise<ReadonlyMap<string, readonly ManualStep[]>> {
  const dockerfiles = await generatorDockerfiles(reading);
  const composeNames = await composeRunNames(reading);
  if (dockerfiles.size === 0 && composeNames.length === 0) {
    return new Map();
  }
  const { commands } = await reading.commandIndex();
  const names = new Set([...composeNames.map(imageName), ...builtTags(commands, dockerfiles)]);
  const steps = new Map<string, ManualStep[]>();
  for (const command of commands) {
    for (const step of readingFile(command.path, () => runStep(command, names))) {
      steps.set(command.path, [...(steps.get(command.path) ?? []), step]);
    }
  }
  return steps;
}
