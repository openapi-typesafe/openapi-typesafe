import type { ComposeIncludeReading } from "./compose-includes.js";
import {
  type DocumentPath,
  type DocumentValue,
  isAliasUse,
  isDocumentString,
} from "./config-documents.js";

/**
 * The services of a Compose file whose containers it cannot read alone. `docker compose` merges
 * the files of a folder that it is given (`compose.yaml` and `compose.override.yaml` by default,
 * others with `-f`): a key of a later file replaces the key of the same service in an earlier
 * one. A service's `extends` gives it the keys of another service that it does not set itself.
 * yaml-container-keys.ts reads an `extends` of a service of the same file; a container whose
 * entrypoint or command another file may set is not known, and yaml-entrypoints.ts reports it.
 */

const SERVICES_KEY = "services";
const EXTENDS_KEY = "extends";
const SERVICE_KEY = "service";
const FILE_KEY = "file";
const MERGE_KEY = "<<";
/** The keys of a Compose container: the entrypoint, and the command it gets as arguments. */
const CONTAINER_KEYS: ReadonlySet<string> = new Set(["entrypoint", "command"]);
const SERVICE_PATH_LENGTH = 2;
/** A field of an extends map: `services.<name>.extends.file`. */
const FIELD_PATH_LENGTH = 4;

/** The service of a Compose map path (`services.gen`), or undefined for another map. */
export function serviceOf(path: DocumentPath): string | undefined {
  const isService = path.length === SERVICE_PATH_LENGTH && path[0] === SERVICES_KEY;
  return isService ? String(path[1]) : undefined;
}

/** A map path past the merge keys at its end (`<<`, `<<.0`): the map that merges. */
function mergingMap(path: DocumentPath): DocumentPath {
  let end = path.length;
  for (;;) {
    if (path[end - 1] === MERGE_KEY) {
      end -= 1;
    } else if (typeof path[end - 1] === "number" && path[end - 2] === MERGE_KEY) {
      end -= 2;
    } else {
      return path.slice(0, end);
    }
  }
}

/** The map whose container key a value is (`command: x`, `command: [x]`), past merges. */
function containerKeyOf(path: DocumentPath): { map: string; key: string } | undefined {
  const at = typeof path.at(-1) === "number" ? path.length - 2 : path.length - 1;
  const key = String(path[at]);
  return CONTAINER_KEYS.has(key)
    ? { map: JSON.stringify(mergingMap(path.slice(0, at))), key }
    : undefined;
}

/**
 * The container keys that each service sets by any of its maps: a merge key gives a service
 * those of the anchor's map, also where an alias refers to it (config-documents.ts).
 */
function serviceContainerKeys(values: readonly DocumentValue[]): Map<string, Set<string>> {
  const maps = new Map<string, Set<string>>();
  const keysOf = (map: string): Set<string> => {
    const keys = maps.get(map) ?? new Set<string>();
    maps.set(map, keys);
    return keys;
  };
  for (const value of values) {
    const found = isAliasUse(value) ? undefined : containerKeyOf(value.path);
    const anchor = isAliasUse(value) ? maps.get(JSON.stringify(value.anchor)) : undefined;
    if (found !== undefined) {
      keysOf(found.map).add(found.key);
    } else if (isAliasUse(value) && anchor !== undefined) {
      const merging = keysOf(JSON.stringify(mergingMap(value.path)));
      for (const key of anchor) {
        merging.add(key);
      }
    }
  }
  const services = new Map<string, Set<string>>();
  for (const [map, keys] of maps) {
    const service = serviceOf(JSON.parse(map) as DocumentPath);
    if (service !== undefined) {
      services.set(service, keys);
    }
  }
  return services;
}

/** The services of a Compose file that set an entrypoint or a command, by any of their maps. */
export const containerServices = (values: readonly DocumentValue[]): ReadonlySet<string> =>
  new Set(serviceContainerKeys(values).keys());

/** What a service's `extends` names: a service, and whether it is one of another file. */
export interface ServiceExtension {
  readonly base: string | undefined;
  readonly isOtherFile: boolean;
}

/** The `extends` of each service: `extends: base`, or `extends: { service, file }`. */
export function serviceExtensions(
  values: readonly DocumentValue[],
): ReadonlyMap<string, ServiceExtension> {
  const found = new Map<string, ServiceExtension>();
  for (const value of values.filter(isDocumentString)) {
    const [services, name, key, field] = value.path;
    if (services === SERVICES_KEY && key === EXTENDS_KEY) {
      const known = found.get(String(name)) ?? { base: undefined, isOtherFile: false };
      const isBase = field === undefined || field === SERVICE_KEY;
      found.set(String(name), {
        base: isBase ? value.value : known.base,
        isOtherFile: known.isOtherFile || field === FILE_KEY,
      });
    }
  }
  return found;
}

/** A service of another file that a service extends: the file as written, and the service. */
export interface FileExtension {
  /** The service that extends. */
  readonly name: string;
  readonly file: string;
  readonly service: string | undefined;
}

/** The `extends` of the services that name another file (`extends: { file: common.yml }`). */
export function fileExtensions(values: readonly DocumentValue[]): FileExtension[] {
  const fields = new Map<string, Map<string, string>>();
  for (const { path, value } of values.filter(isDocumentString)) {
    const [services, name, key, field] = path;
    if (services === SERVICES_KEY && key === EXTENDS_KEY && path.length === FIELD_PATH_LENGTH) {
      const found = fields.get(String(name)) ?? new Map<string, string>();
      fields.set(String(name), found.set(String(field), value));
    }
  }
  return [...fields].flatMap(([name, found]) => {
    const file = found.get(FILE_KEY);
    return file === undefined ? [] : [{ name, file, service: found.get(SERVICE_KEY) }];
  });
}

/** How a YAML file's kind reads its services: Compose files have them. */
export interface ComposeReading extends ComposeIncludeReading {
  readonly hasServices?: boolean;
  /** The services whose entrypoint or command another file of the folder sets. */
  readonly outsideServices?: ReadonlySet<string>;
}

/** What the containers of a Compose file are read with. */
export interface ComposeServices {
  readonly extensions: ReadonlyMap<string, ServiceExtension>;
  /** The services whose entrypoint or command another file may set. */
  readonly unknown: ReadonlySet<string>;
}

/** What one service says of its container: known, not known, or the same as its base's. */
type UnknownStep = { readonly isUnknown: boolean } | { readonly base: string };

/** Whether a service's container keys may come from another file, before its bases. */
function unknownStep(name: string, context: UnknownContext): UnknownStep {
  const extension = context.extensions.get(name);
  if (context.outside.has(name) || context.included.has(name)) {
    return { isUnknown: true };
  }
  if (extension === undefined || context.setsBoth(name)) {
    return { isUnknown: false };
  }
  const { base, isOtherFile } = extension;
  const isMissing = base === undefined || !context.services.has(base);
  return isOtherFile || isMissing ? { isUnknown: true } : { base };
}

/**
 * Whether a service's container keys may come from another file, also through its bases; an
 * `extends` cycle is not known. Each service on the walk gets the answer of its start, which
 * does not depend on where a walk starts: a chain of `extends` costs one walk, not one per
 * service.
 */
function isUnknown(start: string, context: UnknownContext, answers: Map<string, boolean>): boolean {
  const walked = new Set<string>();
  let answer: boolean | undefined;
  for (let name = start; answer === undefined; ) {
    const step = answers.has(name)
      ? { isUnknown: answers.get(name) === true }
      : unknownStep(name, context);
    walked.add(name);
    if ("isUnknown" in step) {
      answer = step.isUnknown;
    } else if (walked.has(step.base)) {
      answer = true;
    } else {
      name = step.base;
    }
  }
  for (const name of walked) {
    answers.set(name, answer);
  }
  return answer;
}

interface UnknownContext {
  readonly extensions: ReadonlyMap<string, ServiceExtension>;
  readonly outside: ReadonlySet<string>;
  /** The services an included file defines: one defined again is a Compose error. */
  readonly included: ReadonlySet<string>;
  readonly services: ReadonlySet<string>;
  readonly setsBoth: (name: string) => boolean;
}

/** The services of the file whose entrypoint and command are both its own, by its own maps. */
function servicesSettingBoth(values: readonly DocumentValue[]): (name: string) => boolean {
  const keys = serviceContainerKeys(values);
  return (name) => keys.get(name)?.size === CONTAINER_KEYS.size;
}

const NO_SERVICES: ReadonlySet<string> = new Set();

/**
 * The services of a Compose file and those whose container is not known: another file of its
 * folder sets their entrypoint or command (`outside`), an included file defines them too, or they
 * get one from a service of another file, or of none, through `extends`.
 */
export function composeServices(
  values: readonly DocumentValue[],
  reading: ComposeReading,
): ComposeServices {
  const extensions = serviceExtensions(values);
  const services = values.flatMap(({ path }) =>
    path[0] === SERVICES_KEY ? [String(path[1])] : [],
  );
  const context: UnknownContext = {
    extensions,
    outside: reading.outsideServices ?? NO_SERVICES,
    included: reading.includedServices ?? NO_SERVICES,
    services: new Set(services),
    setsBoth: servicesSettingBoth(values),
  };
  const answers = new Map<string, boolean>();
  const unknown = [...context.services].filter((name) => isUnknown(name, context, answers));
  return { extensions, unknown: new Set(unknown) };
}
