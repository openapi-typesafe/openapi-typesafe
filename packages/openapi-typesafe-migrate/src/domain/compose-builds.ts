import { type ServiceString, serviceStringGroups } from "./compose-service-strings.js";
import type { DocumentValue } from "./config-documents.js";
import type { DocumentPath } from "./config-tree.js";

/**
 * The `build` of a Compose service: the Dockerfile of its image, whose `ENV` reaches the
 * container's environment under the service's `env_file` and `environment`
 * (compose-env-files.ts). `build: dir` and `build: { context, dockerfile, target }` name a file
 * of the project; `dockerfile_inline` holds the Dockerfile itself.
 */

const SERVICES_KEY = "services";
const BUILD_KEY = "build";
const CONTEXT_KEY = "context";
const DOCKERFILE_KEY = "dockerfile";
const INLINE_KEY = "dockerfile_inline";
const TARGET_KEY = "target";
const DEFAULT_CONTEXT = ".";
const DEFAULT_DOCKERFILE = "Dockerfile";
const PATH_SEPARATOR = "/";
/** A context that is not a folder of the project: a Git or HTTP URL. */
const REMOTE_CONTEXT_RE = /^[a-z][a-z0-9+.-]*:\/\/|^git@/i;

/** The Dockerfile of a service's image: a path as the Compose file writes it, or its text. */
export type ServiceDockerfile =
  | { readonly kind: "file"; readonly written: string; readonly target?: string }
  | { readonly kind: "inline"; readonly text: string; readonly target?: string };

/** The parts of a service's `build` that the Compose file writes. */
interface BuildParts {
  context?: string;
  dockerfile?: string;
  inline?: string;
  target?: string;
}

/** The `build` part that a value at `key` below its service gives, or undefined for none read. */
function buildPart([build, part, ...rest]: DocumentPath): keyof BuildParts | undefined {
  if (build !== BUILD_KEY) {
    return undefined;
  }
  if (part === undefined) {
    return CONTEXT_KEY;
  }
  const parts: Record<string, keyof BuildParts> = {
    [CONTEXT_KEY]: "context",
    [DOCKERFILE_KEY]: "dockerfile",
    [INLINE_KEY]: "inline",
    [TARGET_KEY]: "target",
  };
  return rest.length === 0 && typeof part === "string" ? parts[part] : undefined;
}

/** The `build` parts that one group of service strings gives, or undefined for none. */
function groupBuildParts(strings: readonly ServiceString[]): BuildParts | undefined {
  let parts: BuildParts | undefined;
  for (const { value, key } of strings) {
    const part = buildPart(key);
    if (part !== undefined) {
      parts ??= {};
      parts[part] = value.value;
    }
  }
  return parts;
}

/**
 * The `build` parts of each service that has one, also where an alias gives them (`build: *b`;
 * compose-service-strings.ts), each group read once. A `build` that holds no string
 * (`build: {}`) builds from `.`.
 */
function buildParts(values: readonly DocumentValue[]): Map<string, BuildParts> {
  const builds = new Map<string, BuildParts>();
  for (const value of values) {
    const [top, service, key] = value.place.head;
    const isBuild = top === SERVICES_KEY && key === BUILD_KEY && typeof service === "string";
    if (isBuild && !builds.has(service)) {
      builds.set(service, {});
    }
  }
  for (const { services, strings } of serviceStringGroups(values)) {
    const parts = groupBuildParts(strings);
    for (const service of parts === undefined ? [] : services) {
      builds.set(service, { ...builds.get(service), ...parts });
    }
  }
  return builds;
}

function withoutTrailingSeparators(path: string): string {
  let end = path.length;
  while (end > 0 && path.charAt(end - 1) === PATH_SEPARATOR) {
    end--;
  }
  return path.slice(0, end);
}

/** The Dockerfile a service's `build` names, or undefined where it is not a project file. */
function dockerfileOf(parts: BuildParts): ServiceDockerfile | undefined {
  const target = parts.target === undefined ? {} : { target: parts.target };
  if (parts.inline !== undefined) {
    return { kind: "inline", text: parts.inline, ...target };
  }
  const context = parts.context ?? DEFAULT_CONTEXT;
  const dockerfile = parts.dockerfile ?? DEFAULT_DOCKERFILE;
  if (REMOTE_CONTEXT_RE.test(context)) {
    return undefined;
  }
  const written = dockerfile.startsWith(PATH_SEPARATOR)
    ? dockerfile
    : `${withoutTrailingSeparators(context)}${PATH_SEPARATOR}${dockerfile}`;
  return { kind: "file", written, ...target };
}

/** The Dockerfile of each service of a Compose file that builds its image from one. */
export function serviceDockerfiles(
  values: readonly DocumentValue[],
): Map<string, ServiceDockerfile> {
  const found = new Map<string, ServiceDockerfile>();
  for (const [service, parts] of buildParts(values)) {
    const dockerfile = dockerfileOf(parts);
    if (dockerfile !== undefined) {
      found.set(service, dockerfile);
    }
  }
  return found;
}
