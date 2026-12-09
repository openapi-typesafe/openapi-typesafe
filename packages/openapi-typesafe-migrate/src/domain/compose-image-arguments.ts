import type { Finding, Locate } from "./argument-findings.js";
import { composeBuildArgumentFindings } from "./compose-build-arguments.js";
import type { DocumentString } from "./config-documents.js";
import { FLAG_RENAMES, mayNameGenerator } from "./package-names.js";

/**
 * The `command` of a Compose service that builds its image and sets no `entrypoint` (ADR-048,
 * twenty-first review): Docker passes it to the image's `ENTRYPOINT` as arguments, and an
 * exec-form `ENTRYPOINT ["npx", "openapi-typescript", "a.yaml"]` is renamed in the Dockerfile.
 * Old flags in such a command would reach the renamed generator, so they get a step where Compose
 * writes them. A command that names the generator itself is a command of its own, which the
 * container reader migrates (yaml-entrypoints.ts).
 */

const SERVICES_KEY = "services";
const BUILD_KEY = "build";
const COMMAND_KEY = "command";
const ENTRYPOINT_KEY = "entrypoint";
const BLANKS_RE = /\s+/;

/** The service and key of a value below `services.<name>.<key>`, or undefined. */
function serviceKeyOf(value: DocumentString): { service: string; key: string } | undefined {
  const [top, service, key] = value.path;
  return top === SERVICES_KEY && typeof service === "string" && typeof key === "string"
    ? { service, key }
    : undefined;
}

/** The strings of each service's `command`, and the services that build and set no entrypoint. */
function serviceCommands(strings: readonly DocumentString[]) {
  const commands = new Map<string, DocumentString[]>();
  const built = new Set<string>();
  const entered = new Set<string>();
  for (const value of strings) {
    const place = serviceKeyOf(value);
    if (place?.key === COMMAND_KEY) {
      commands.set(place.service, [...(commands.get(place.service) ?? []), value]);
    }
    if (place?.key === BUILD_KEY) {
      built.add(place.service);
    }
    if (place?.key === ENTRYPOINT_KEY) {
      entered.add(place.service);
    }
  }
  const isArguments = (service: string) => built.has(service) && !entered.has(service);
  return [...commands].filter(([service]) => isArguments(service)).map(([, values]) => values);
}

/** The steps of the old flags that a built image's entrypoint gets from Compose (above). */
export function composeImageArgumentFindings(
  strings: readonly DocumentString[],
  locate: Locate,
): Finding[] {
  return serviceCommands(strings).flatMap((values): Finding[] => {
    const words = values.flatMap(({ value }) => value.trim().split(BLANKS_RE));
    const flags = [...new Set(words.filter((word) => FLAG_RENAMES.has(word)))];
    const first = values[0];
    if (first === undefined || flags.length === 0 || values.some(namesGenerator)) {
      return [];
    }
    const manualStep = { kind: "caller-arguments" as const, location: locate(first.start), flags };
    return [{ offset: first.start, manualStep }];
  });
}

const namesGenerator = ({ value }: DocumentString): boolean => mayNameGenerator(value);

/** The steps of the values a Compose file gives the images it builds. */
export const composeImageFindings = (
  strings: readonly DocumentString[],
  locate: Locate,
): Finding[] => [
  ...composeBuildArgumentFindings(strings, locate),
  ...composeImageArgumentFindings(strings, locate),
];
