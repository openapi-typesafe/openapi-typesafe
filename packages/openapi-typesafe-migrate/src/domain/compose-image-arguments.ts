import type { Finding, Locate } from "./argument-findings.js";
import { composeBuildArgumentFindings } from "./compose-build-arguments.js";
import { type ServiceDockerfile, serviceDockerfiles } from "./compose-builds.js";
import { type ServiceString, serviceStringGroups } from "./compose-service-strings.js";
import type { DocumentValue } from "./config-documents.js";
import type { DocumentPath, DocumentString } from "./config-tree.js";
import { imageArgumentsReach } from "./image-entrypoint-kinds.js";
import { FLAG_RENAMES, mayNameGenerator } from "./package-names.js";
import type { SourcedRead } from "./shell-policy/sourced-scripts.js";

/**
 * The `command` of a Compose service that sets no `entrypoint` (ADR-048, twenty-first review):
 * Docker passes it to the image's `ENTRYPOINT` as arguments, and an exec-form
 * `ENTRYPOINT ["npx", "openapi-typescript", "a.yaml"]` is renamed in the Dockerfile. Old flags
 * in such a command would reach the renamed generator, so they get a step where Compose writes
 * them. A command that names the generator itself is a command of its own, which the container
 * reader migrates (yaml-entrypoints.ts). Round 20: the image is the one the service builds, or
 * the one another service of the file builds under the same `image` name; its Dockerfile says
 * whether its entrypoint gets the words (image-entrypoint-kinds.ts). An `entrypoint` the service
 * sets, even `[]`, replaces the image's; a Dockerfile the tool cannot read keeps the step.
 */

const SERVICES_KEY = "services";
const COMMAND_KEY = "command";
const ENTRYPOINT_KEY = "entrypoint";
const IMAGE_KEY = "image";
const BLANKS_RE = /\s+/;

/** Reads a file that the Compose file names, by the path as written; undefined when unread. */
export type ComposeFileRead = (written: string) => SourcedRead | undefined;

/**
 * What the file writes for each service: its command, whether it sets an entrypoint, its image.
 * A command that an alias gives is the one list of its group (compose-service-strings.ts), so
 * services that use one node share it.
 */
interface ServiceParts {
  commands: readonly DocumentString[];
  isEntered: boolean;
  image?: string;
}

/** The service and key of a path below `services.<name>.<key>`, or undefined. */
function serviceKeyOf([top, service, key]: DocumentPath) {
  return top === SERVICES_KEY && typeof service === "string" && typeof key === "string"
    ? { service, key }
    : undefined;
}

/** The parts that one group of service strings gives (above). */
function groupParts(strings: readonly ServiceString[]): Partial<ServiceParts> {
  const commands = strings.filter(({ key: [part] }) => part === COMMAND_KEY);
  const image = strings.findLast(({ key: [part] }) => part === IMAGE_KEY)?.value.value;
  const isEntered = strings.some(({ key: [part] }) => part === ENTRYPOINT_KEY);
  return {
    ...(commands.length === 0 ? {} : { commands: commands.map(({ value }) => value) }),
    ...(image === undefined ? {} : { image }),
    ...(isEntered ? { isEntered } : {}),
  };
}

/**
 * The parts of each service that the file writes (above), also where an alias gives them, each
 * group read once. Any value of `entrypoint` sets one, even `[]` or an alias.
 */
function serviceParts(values: readonly DocumentValue[]): Map<string, ServiceParts> {
  const services = new Map<string, ServiceParts>();
  const partsOf = (service: string) => {
    const parts = services.get(service) ?? { commands: [], isEntered: false };
    services.set(service, parts);
    return parts;
  };
  for (const value of values) {
    const place = serviceKeyOf(value.place.head);
    if (place !== undefined) {
      partsOf(place.service).isEntered ||= place.key === ENTRYPOINT_KEY;
    }
  }
  for (const { services: names, strings } of serviceStringGroups(values)) {
    const given = groupParts(strings);
    for (const service of names) {
      const parts = partsOf(service);
      Object.assign(parts, given, { isEntered: parts.isEntered || given.isEntered === true });
    }
  }
  return services;
}

/** Whether the words of a run of the image a Dockerfile builds may reach the generator. */
function reachesGenerator(dockerfile: ServiceDockerfile, read: ComposeFileRead): boolean {
  if (dockerfile.kind === "inline") {
    return imageArgumentsReach(dockerfile.text, dockerfile.target) === "generator";
  }
  const found = read(dockerfile.written);
  if (found?.kind === "missing") {
    return false;
  }
  const text = found?.kind === "read" ? found.text : undefined;
  return text === undefined || imageArgumentsReach(text, dockerfile.target) === "generator";
}

/** The services whose image's entrypoint gets their command as arguments of the generator. */
function generatorServices(values: readonly DocumentValue[], read: ComposeFileRead) {
  const services = serviceParts(values);
  const builds = serviceDockerfiles(values);
  const byImage = new Map<string, ServiceDockerfile>();
  for (const [service, dockerfile] of builds) {
    const image = services.get(service)?.image;
    if (image !== undefined) {
      byImage.set(image, dockerfile);
    }
  }
  return [...services].filter(([service, parts]) => {
    const dockerfile = builds.get(service) ?? byImage.get(parts.image ?? "");
    const isReached = dockerfile !== undefined && reachesGenerator(dockerfile, read);
    return isReached && !parts.isEntered;
  });
}

/**
 * The names that run an image of the file whose entrypoint gets the run's words as arguments of
 * the generator: its services (`docker compose run gen …`) and their images (`docker run img …`).
 */
export function composeGeneratorRunNames(
  values: readonly DocumentValue[],
  read: ComposeFileRead,
): string[] {
  return generatorServices(values, read).flatMap(([service, { image }]) =>
    image === undefined ? [service] : [service, image],
  );
}

const namesGenerator = ({ value }: DocumentString): boolean => mayNameGenerator(value);

/** The step of the old flags of one command, or none. */
function commandFinding(commands: readonly DocumentString[], locate: Locate): Finding[] {
  const words = commands.flatMap(({ value }) => value.trim().split(BLANKS_RE));
  const flags = [...new Set(words.filter((word) => FLAG_RENAMES.has(word)))];
  const first = commands[0];
  if (first === undefined || flags.length === 0 || commands.some(namesGenerator)) {
    return [];
  }
  const manualStep = { kind: "caller-arguments" as const, location: locate(first.start), flags };
  return [{ offset: first.start, manualStep }];
}

/**
 * The steps of the old flags that a built image's entrypoint gets from Compose (above): a
 * command that many services share is read once.
 */
export function composeImageArgumentFindings(
  values: readonly DocumentValue[],
  locate: Locate,
  read: ComposeFileRead,
): Finding[] {
  const commands = new Set(generatorServices(values, read).map(([, parts]) => parts.commands));
  return [...commands].flatMap((command) => commandFinding(command, locate));
}

/** How a YAML file is read: as a Compose file or not, with the files it names, read. */
export interface ComposeReading {
  readonly hasServices?: boolean;
  readonly envFiles?: ReadonlyMap<string, SourcedRead>;
}

/** The steps of the values a Compose file gives the images it builds; none for other files. */
export function composeImageFindings(
  values: readonly DocumentValue[],
  locate: Locate,
  { hasServices, envFiles }: ComposeReading,
): Finding[] {
  const read: ComposeFileRead = (written) => envFiles?.get(written);
  return hasServices === true
    ? [
        ...composeBuildArgumentFindings(values, locate),
        ...composeImageArgumentFindings(values, locate, read),
      ]
    : [];
}
