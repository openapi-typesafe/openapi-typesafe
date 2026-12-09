import { CONTAINER_OPTIONS } from "./command-launchers.js";
import { projectPathFrom } from "./relative-references.js";
import { type PassedFlags, passedFlags } from "./shell-policy/caller-arguments.js";

/**
 * The commands that run a container or build an image (round 20), read from their words: `docker
 * run [options] <image> <words>`, `docker compose run [options] <service> <words>` (also
 * `docker-compose` and Podman's), and `docker build -t <tag> [-f <file>] <context>`. A run gives
 * its words to the image's entrypoint, so where that entrypoint runs the generator they are
 * generator arguments (image-entrypoint-kinds.ts); a `--entrypoint` option replaces it.
 */

/** The words that start a command, longest first, and what the command does. */
const RUNS: readonly (readonly string[])[] = [
  ["docker", "compose", "run"],
  ["docker", "container", "run"],
  ["podman", "compose", "run"],
  ["podman", "container", "run"],
  ["docker-compose", "run"],
  ["podman-compose", "run"],
  ["docker", "run"],
  ["podman", "run"],
];
const BUILDS: readonly (readonly string[])[] = [
  ["docker", "buildx", "build"],
  ["docker", "image", "build"],
  ["docker", "build"],
  ["podman", "build"],
  ["buildah", "bud"],
];

const ENTRYPOINT_OPTION = "--entrypoint";
const TAG_OPTIONS: ReadonlySet<string> = new Set(["-t", "--tag"]);
const FILE_OPTIONS: ReadonlySet<string> = new Set(["-f", "--file"]);
/** Options of a build that take a value, besides the tag and the file. */
const BUILD_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  ...["--build-arg", "--target", "--platform", "--network", "--secret", "--ssh", "--label"],
  ...["--cache-from", "--cache-to", "--output", "-o", "--progress", "--build-context"],
]);
const OPTION_PREFIX = "-";
const VALUE_JOINER = "=";
const DEFAULT_DOCKERFILE = "Dockerfile";
const PATH_SEPARATOR = "/";
const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;
/** The tag Docker adds to an image name that has none. */
const LATEST_TAG = ":latest";

/** An image name as Docker reads it: `gen` and `gen:latest` are one image. */
export const imageName = (written: string): string =>
  written.endsWith(LATEST_TAG) ? written.slice(0, -LATEST_TAG.length) : written;

/** The words after the program words a command starts with, or undefined for another command. */
function wordsAfter(values: readonly string[], starts: readonly (readonly string[])[]) {
  const first = values.findIndex((value) => !ASSIGNMENT_RE.test(value));
  const words = first < 0 ? [] : values.slice(first);
  const start = starts.find((one) => one.every((word, index) => words[index] === word));
  return start === undefined ? undefined : words.slice(start.length);
}

/** The options before the first operand, with their values, and the words from it on. */
function splitOptions(words: readonly string[], valueOptions: ReadonlySet<string>) {
  const options = new Map<string, string[]>();
  let index = 0;
  while (index < words.length && (words[index] as string).startsWith(OPTION_PREFIX)) {
    const [name = "", joined] = (words[index] as string).split(VALUE_JOINER, 2);
    const takesValue = joined === undefined && valueOptions.has(name);
    const value = joined ?? (takesValue ? words[index + 1] : undefined) ?? "";
    options.set(name, [...(options.get(name) ?? []), value]);
    index += takesValue ? 2 : 1;
  }
  return { options, operands: words.slice(index) };
}

/** A run of an image or a service: its name, and what its words pass to the entrypoint. */
export interface ContainerRun {
  readonly name: string;
  readonly passed: PassedFlags;
}

/** The run a command's words make, or undefined for no run or one that sets its entrypoint. */
export function containerRun(values: readonly string[]): ContainerRun | undefined {
  const words = wordsAfter(values, RUNS);
  const { options, operands } = splitOptions(words ?? [], CONTAINER_OPTIONS);
  const [name, ...passed] = operands;
  if (words === undefined || name === undefined || options.has(ENTRYPOINT_OPTION)) {
    return undefined;
  }
  return { name: imageName(name), passed: passedFlags(passed) };
}

/** A build of an image: the Dockerfile it reads, as a project path, and the tags it gives. */
export interface ImageBuild {
  readonly dockerfile: string | undefined;
  readonly tags: readonly string[];
}

/** The build a command's words make in `folder`, or undefined for no build. */
export function imageBuild(values: readonly string[], folder: string): ImageBuild | undefined {
  const words = wordsAfter(values, BUILDS);
  const valueOptions = new Set([...TAG_OPTIONS, ...FILE_OPTIONS, ...BUILD_VALUE_OPTIONS]);
  const { options, operands } = splitOptions(words ?? [], valueOptions);
  if (words === undefined) {
    return undefined;
  }
  const tags = [...TAG_OPTIONS].flatMap((option) => options.get(option) ?? []).map(imageName);
  const file = [...FILE_OPTIONS].flatMap((option) => options.get(option) ?? []).at(-1);
  const context = operands[0] ?? ".";
  const written = file ?? `${context}${PATH_SEPARATOR}${DEFAULT_DOCKERFILE}`;
  return { dockerfile: projectPathFrom(folder, written), tags };
}
