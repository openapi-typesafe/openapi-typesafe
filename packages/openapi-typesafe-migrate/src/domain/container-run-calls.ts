import { readOptions } from "./cli-option-reader.js";
import { closedSet, openSet } from "./closed-set.js";
import {
  COMPOSE_GLOBAL,
  COMPOSE_RUN,
  CONTAINER_RUN,
  DOCKER_GLOBAL,
  IMAGE_BUILD,
  type OptionTable,
  PODMAN_GLOBAL,
} from "./container-cli-options.js";
import { projectPathFrom } from "./relative-references.js";
import { type PassedFlags, passedFlags } from "./shell-policy/caller-arguments.js";

/**
 * The commands that run a container or build an image (round 20), read from their words: `docker
 * run [options] <image> <words>`, `docker compose run [options] <service> <words>` (also
 * `docker-compose` and Podman's), and `docker build -t <tag> [-f <file>] <context>`. A run gives
 * its words to the image's entrypoint, so where that entrypoint runs the generator they are
 * generator arguments (image-entrypoint-kinds.ts); a `--entrypoint` option replaces it.
 *
 * Round 21 (ADR-048 item 6): the options are read by the tables of container-cli-options.ts,
 * global ones before the command too (`docker --context x run`, `docker compose -f a.yaml run`).
 * An option no table knows, or an image the shell computes (`$(docker build -q .)`, `$TAG`),
 * leaves the image and the position of its words unknown: such a run is an unknown run, which
 * gets a step wherever the project builds an image that runs the generator, and such a build may
 * give its tags to that image.
 */

/** The programs that run containers, and the global options of each. */
const ENGINES: ReadonlyMap<string, OptionTable> = new Map([
  ["docker", DOCKER_GLOBAL],
  ["podman", PODMAN_GLOBAL],
]);
const COMPOSE_PROGRAMS: ReadonlySet<string> = new Set(["docker-compose", "podman-compose"]);
const BUILDAH = "buildah";
const COMPOSE = "compose";
const RUN = "run";
const BUILD = "build";
/** The command words before `run` or `build` that name the same command. */
const RUN_STARTS: readonly (readonly string[])[] = [[RUN], ["container", RUN]];
const BUILD_STARTS: readonly (readonly string[])[] = [
  [BUILD],
  ["buildx", BUILD],
  ["image", BUILD],
  ["builder", BUILD],
];
const BUILDAH_STARTS: readonly (readonly string[])[] = [["bud"], [BUILD]];
const ENTRYPOINT_OPTION = "--entrypoint";
const TAG_OPTIONS: readonly string[] = ["-t", "--tag"];
/** The options of a container command that name the Dockerfile or the Compose file it reads. */
export const CONTAINER_FILE_OPTIONS: readonly string[] = ["-f", "--file"];
const TAG_JOINED_RE = /^(?:--tag=|-t)(.+)$/;
const DEFAULT_DOCKERFILE = "Dockerfile";
const PATH_SEPARATOR = "/";
const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;
/** A word the shell computes: its value is known only when the command runs. */
const COMPUTED_RE = /[$`]/;
/** A context read from standard input: its Dockerfile is not a project file. */
const STDIN_CONTEXT = "-";
/** The tag Docker adds to an image name that has none. */
const LATEST_TAG = ":latest";

/** An image name as Docker reads it: `gen` and `gen:latest` are one image. */
export const imageName = (written: string): string =>
  written.endsWith(LATEST_TAG) ? written.slice(0, -LATEST_TAG.length) : written;

/** A container command after its program and global options, or one whose options are unknown. */
type ContainerCommand =
  | { readonly kind: "engine" | "compose" | "buildah"; readonly words: readonly string[] }
  | { readonly kind: "unknown"; readonly words: readonly string[] };

/** The words after the global options of a table, or the command as unknown. */
function afterGlobals(
  kind: "engine" | "compose",
  words: readonly string[],
  globals: OptionTable,
): ContainerCommand {
  const read = readOptions(words, globals);
  return read.kind === "read" ? { kind, words: read.rest } : { kind: "unknown", words };
}

/** The container command of a command's words (above), or undefined for another program. */
function containerCommand(values: readonly string[]): ContainerCommand | undefined {
  const first = values.findIndex((value) => !ASSIGNMENT_RE.test(value));
  const program = (values[first] ?? "").split(PATH_SEPARATOR).at(-1) ?? "";
  const words = values.slice(first + 1);
  const globals = ENGINES.get(program);
  if (globals !== undefined) {
    const engine = afterGlobals("engine", words, globals);
    return engine.kind === "engine" && engine.words[0] === COMPOSE
      ? afterGlobals("compose", engine.words.slice(1), COMPOSE_GLOBAL)
      : engine;
  }
  if (COMPOSE_PROGRAMS.has(program)) {
    return afterGlobals("compose", words, COMPOSE_GLOBAL);
  }
  return program === BUILDAH ? { kind: "buildah", words } : undefined;
}

/** The words after the first of `starts` that starts `words`, or undefined. */
function afterStart(words: readonly string[], starts: readonly (readonly string[])[]) {
  const start = starts.find((one) => one.every((word, index) => words[index] === word));
  return start === undefined ? undefined : words.slice(start.length);
}

/** A run of an image or a service: its name, and what its words pass to the entrypoint. */
export type ContainerRun =
  | { readonly kind: "run"; readonly name: string; readonly passed: PassedFlags }
  | { readonly kind: "unknown"; readonly passed: PassedFlags };

/** A run whose image or options the tool cannot read: its words are open. */
const UNKNOWN_RUN: ContainerRun = { kind: "unknown", passed: openSet("open-words") };

/** The words of a run after `run` and the table of its options, or undefined for no run. */
function runWords(command: ContainerCommand) {
  if (command.kind === "compose") {
    const words = afterStart(command.words, [[RUN]]);
    return words === undefined ? undefined : { words, table: COMPOSE_RUN };
  }
  const words = command.kind === "engine" ? afterStart(command.words, RUN_STARTS) : undefined;
  return words === undefined ? undefined : { words, table: CONTAINER_RUN };
}

/**
 * The run a command's words make, or undefined for no run. A run that sets its entrypoint passes no
 * words to the generator; one whose options or image are not known is an unknown run (above).
 */
export function containerRun(values: readonly string[]): ContainerRun | undefined {
  const command = containerCommand(values);
  if (command === undefined) {
    return undefined;
  }
  if (command.kind === "unknown") {
    return command.words.includes(RUN) ? UNKNOWN_RUN : undefined;
  }
  const run = runWords(command);
  const read = run === undefined ? undefined : readOptions(run.words, run.table);
  if (read === undefined) {
    return undefined;
  }
  const [name, ...passed] = read.kind === "read" ? read.rest : [];
  const isReplaced = read.kind === "read" && read.options.has(ENTRYPOINT_OPTION);
  if (read.kind === "unknown" || name === undefined || COMPUTED_RE.test(name)) {
    return read.kind === "read" && (name === undefined || isReplaced) ? undefined : UNKNOWN_RUN;
  }
  // A run that sets its own entrypoint runs the image, but its words reach no generator.
  const words = isReplaced ? closedSet<string>([]) : passedFlags(passed);
  return { kind: "run", name: imageName(name), passed: words };
}

/** A build of an image: the Dockerfile it reads, as a project path, and the tags it gives. */
export type ImageBuild =
  | { readonly kind: "build"; readonly dockerfile: string | undefined; readonly tags: string[] }
  | { readonly kind: "unknown"; readonly tags: readonly string[] };

/** The tags of a build whose options are not known: each word after a tag option. */
function unreadTags(words: readonly string[]): string[] {
  return words.flatMap((word, index) => {
    const joined = TAG_JOINED_RE.exec(word)?.[1];
    const next = TAG_OPTIONS.includes(word) ? words[index + 1] : undefined;
    const tag = joined ?? next;
    return tag === undefined ? [] : [imageName(tag)];
  });
}

/** The words of a build after its command words, or undefined for no build. */
function buildWords(command: ContainerCommand): readonly string[] | undefined {
  switch (command.kind) {
    case "engine":
      return afterStart(command.words, BUILD_STARTS);
    case "buildah":
      return afterStart(command.words, BUILDAH_STARTS);
    case "unknown":
      return command.words.includes(BUILD) ? command.words : undefined;
    default:
      return undefined;
  }
}

/** The build a command's words make in `folder`, or undefined for no build (above). */
export function imageBuild(values: readonly string[], folder: string): ImageBuild | undefined {
  const command = containerCommand(values);
  const words = command === undefined ? undefined : buildWords(command);
  if (command === undefined || words === undefined) {
    return undefined;
  }
  const read = readOptions(words, IMAGE_BUILD);
  if (command.kind === "unknown" || read.kind === "unknown") {
    return { kind: "unknown", tags: unreadTags(words) };
  }
  const tags = TAG_OPTIONS.flatMap((option) => read.options.get(option) ?? []).map(imageName);
  const file = CONTAINER_FILE_OPTIONS.flatMap((option) => read.options.get(option) ?? []).at(-1);
  const context = read.rest[0] ?? ".";
  const written = file ?? `${context}${PATH_SEPARATOR}${DEFAULT_DOCKERFILE}`;
  const isComputed = COMPUTED_RE.test(written) || context === STDIN_CONTEXT;
  return isComputed
    ? { kind: "unknown", tags }
    : { kind: "build", dockerfile: projectPathFrom(folder, written), tags };
}
