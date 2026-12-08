import type { DocumentValue } from "./config-documents.js";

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

/** The key of a `build` part that a value gives, or undefined for none the tool reads. */
function buildPart(value: DocumentValue): keyof BuildParts | undefined {
  const [, , , part] = value.place.head;
  const { length } = value.place.head;
  if (length === 3) {
    return CONTEXT_KEY;
  }
  const parts: Record<string, keyof BuildParts> = {
    [CONTEXT_KEY]: "context",
    [DOCKERFILE_KEY]: "dockerfile",
    [INLINE_KEY]: "inline",
    [TARGET_KEY]: "target",
  };
  return length === 4 && typeof part === "string" ? parts[part] : undefined;
}

/** The `build` parts of each service that has one. */
function buildParts(values: readonly DocumentValue[]): Map<string, BuildParts> {
  const builds = new Map<string, BuildParts>();
  for (const value of values) {
    const [top, service, key] = value.place.head;
    if (top !== SERVICES_KEY || key !== BUILD_KEY || typeof service !== "string") {
      continue;
    }
    const parts = builds.get(service) ?? {};
    builds.set(service, parts);
    const part = buildPart(value);
    if (part !== undefined && value.kind === "scalar") {
      parts[part] = value.value;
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
