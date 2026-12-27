import { type ComposeServices, serviceOf } from "./compose-services.js";
import type { DocumentPath, DocumentValue } from "./config-documents.js";
import type { ContainerUnknown } from "./migration-findings.js";
import {
  ARGUMENT_KEYS,
  isKeyValue,
  type KeyEvent,
  type KeyValue,
  keyEvents,
} from "./paired-key-values.js";

/**
 * The containers of a YAML file, as their keys pair in one map: Compose, GitLab and CircleCI
 * images append `command` to `entrypoint`, Kubernetes appends `args` to `command`, and a GitHub
 * Docker action (`runs`, or the `with` of a `docker://` step) `args` to `entrypoint`, also through
 * a merge key (`<<: *gen`). A key the map sets itself wins over the one a merge key gives, whatever
 * its value: Compose `entrypoint: []`, `entrypoint: null` and `entrypoint: !reset` clear it.
 * A Compose service gets the keys it does not set from the service its `extends` names. A value
 * that only adds to a command (`args` alone) runs the image's own program, which the file does not
 * name. yaml-entrypoints.ts reads the commands they run.
 */

/** The key of the arguments that a container gives the image's own program when it is alone. */
const IMAGE_ARGUMENTS_KEY = "args";
/** The keys a Compose service gets from the service it extends. */
const EXTENDED_KEYS = ["entrypoint", "command"] as const;

/** The paired values of one map (its path as text): its own, and those its merge keys give. */
interface MapValues {
  readonly map: string;
  readonly own: Map<string, KeyValue>;
  readonly merged: Map<string, KeyValue>;
}

/** Gives `map` the paired values of the anchor's map that no earlier merge gave it. */
function mergeAnchor(map: MapValues, anchor: MapValues | undefined): void {
  for (const value of [...(anchor?.own.values() ?? []), ...(anchor?.merged.values() ?? [])]) {
    if (!map.merged.has(value.key)) {
      map.merged.set(value.key, value);
    }
  }
}

/** The latest map at a path, or a new one when `key` is already its own (another document). */
function mapAt(maps: MapValues[], latest: Map<string, MapValues>, path: string, key?: string) {
  const map = latest.get(path);
  if (map !== undefined && (key === undefined || !map.own.has(key))) {
    return map;
  }
  const created: MapValues = { map: path, own: new Map(), merged: new Map() };
  maps.push(created);
  latest.set(path, created);
  return created;
}

/**
 * The paired values of each map. A key of its own that the map already has starts another map at
 * the same path, a document of the stream; the first merge that gives a key gives it.
 */
function mapValues(events: readonly KeyEvent[]): MapValues[] {
  const maps: MapValues[] = [];
  const latest = new Map<string, MapValues>();
  for (const event of events) {
    if (!isKeyValue(event)) {
      mergeAnchor(mapAt(maps, latest, event.map), latest.get(event.anchor));
      continue;
    }
    const map = mapAt(maps, latest, event.map, event.isMerged ? undefined : event.key);
    const values = event.isMerged ? map.merged : map.own;
    if (!values.has(event.key)) {
      values.set(event.key, event);
    }
  }
  return maps;
}

/** One container: its entrypoint (or its only part) and the command it gets as arguments. */
export interface Container {
  readonly entrypoint: KeyValue;
  readonly command: KeyValue | undefined;
  readonly unknown?: ContainerUnknown;
}

/** The container of a map: the value of each key that the map's own keys do not override. */
function containerOf(map: MapValues, services: ComposeServices | undefined): Container[] {
  const keyValue = (key: string): KeyValue | undefined => map.own.get(key) ?? map.merged.get(key);
  const service = serviceOf(JSON.parse(map.map) as DocumentPath) ?? "";
  for (const [key, argumentKeys] of ARGUMENT_KEYS) {
    const entrypoint = keyValue(key);
    if (entrypoint !== undefined) {
      const argumentKey = argumentKeys.find((found) => keyValue(found) !== undefined);
      const command = argumentKey === undefined ? undefined : keyValue(argumentKey);
      const isUnknown = services?.unknown.has(service) === true;
      return [{ entrypoint, command, ...(isUnknown ? { unknown: "other-file" } : {}) }];
    }
  }
  const imageArguments = keyValue(IMAGE_ARGUMENTS_KEY);
  return imageArguments === undefined
    ? []
    : [{ entrypoint: imageArguments, command: undefined, unknown: "image-program" }];
}

/**
 * The value of a key that a service gets from the services it extends in the same file: the
 * first base on the walk that has it; none at a base in another file, or at a base the walk
 * passed (a cycle). The walk is a loop. The services it passes get the same answer: a found
 * value is merged into their maps, and an end with none (not a cycle) is kept in `none`, so a
 * chain of `extends` is walked once per key, not once per service.
 */
function inheritedValue(
  service: string,
  key: string,
  context: ExtendContext,
): KeyValue | undefined {
  const passed = new Set<string>();
  const none = context.none.get(key) ?? new Set<string>();
  context.none.set(key, none);
  for (let current = service; ; ) {
    const extension = context.services.extensions.get(current);
    const base = extension?.isOtherFile === false ? extension.base : undefined;
    if (base === undefined || passed.has(base)) {
      return keptNone(base === undefined, passed, none);
    }
    passed.add(current);
    const map = context.byService.get(base);
    const value = map?.own.get(key) ?? map?.merged.get(key);
    if (value !== undefined) {
      for (const name of [...passed].slice(1)) {
        context.byService.get(name)?.merged.set(key, value);
      }
      return value;
    }
    if (none.has(base)) {
      return keptNone(true, passed, none);
    }
    current = base;
  }
}

/** No value: kept for the services passed where the walk ended off a cycle. */
function keptNone(isEnd: boolean, passed: ReadonlySet<string>, none: Set<string>): undefined {
  if (isEnd) {
    for (const name of passed) {
      none.add(name);
    }
  }
  return undefined;
}

interface ExtendContext {
  readonly byService: ReadonlyMap<string, MapValues>;
  readonly services: ComposeServices;
  /** By key, the services that get no value of it from their bases. */
  readonly none: Map<string, Set<string>>;
}

/** The maps with the keys that each service gets from the service it extends in the file. */
function withExtendedKeys(maps: readonly MapValues[], services: ComposeServices): MapValues[] {
  const byService = new Map<string, MapValues>();
  for (const map of maps) {
    const service = serviceOf(JSON.parse(map.map) as DocumentPath);
    if (service !== undefined) {
      byService.set(service, map);
    }
  }
  const context: ExtendContext = { byService, services, none: new Map() };
  for (const [service, map] of byService) {
    // A key of the map's own wins over a merged one when the container is read (containerOf).
    const missing = EXTENDED_KEYS.filter((key) => !map.merged.has(key));
    for (const key of missing) {
      const value = inheritedValue(service, key, context);
      if (value !== undefined) {
        map.merged.set(key, value);
      }
    }
  }
  return [...maps];
}

/**
 * The containers of the maps of a YAML file, from its string and empty values where used; with
 * the services of a Compose file, its `extends` are read and its unknown containers marked.
 */
export function yamlContainers(
  values: readonly DocumentValue[],
  services?: ComposeServices,
): Container[] {
  const maps = mapValues(keyEvents(values));
  const read = services === undefined ? maps : withExtendedKeys(maps, services);
  return read.flatMap((map) => containerOf(map, services));
}
