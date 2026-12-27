import { type ServiceDockerfile, serviceDockerfiles } from "./compose-builds.js";
import type { DocumentString, DocumentValue } from "./config-documents.js";
import { imageEnvironment } from "./dockerfile-image-env.js";
import { type JobShells, PriorsByValue, type ReadFile, type ValuePriors } from "./job-shells.js";
import { type LeftName, PriorNames, type PriorShell } from "./shell-policy/prior-names.js";

/**
 * Docker Compose `env_file` of a service: each file's `NAME=value` lines reach the container's
 * environment, over the `ENV` of the image the service builds (dockerfile-image-env.ts) and under
 * the service's own `environment`, which wins. The container's shell reads `$$FLAGS` as `$FLAGS`
 * (compose-dollar-escapes.ts), so the files' names are sets at the start of the service's
 * commands, as a Dockerfile `ENV` is for a `RUN`. A file the project does not hold, or whose
 * lines the tool does not read, may set any name. A single `$FLAGS` is no such name: Compose
 * fills it when it reads the file (compose-interpolation.ts).
 */

const SERVICES_KEY = "services";
export const ENV_FILE_KEY = "env_file";
const ENVIRONMENT_KEYS: ReadonlySet<string> = new Set(["environment", "env"]);
const PATH_KEY = "path";
/** A `NAME=value` line; Compose reads no `export` before it. */
const ENV_LINE = /^\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*=(.*)$/;
const COMMENT_LINE = /^\s*(#.*)?$/;
/** Characters of a value that Compose interpolates or unescapes, so its text is not the value. */
const COMPUTED = /[$\\]/;
/** The same for an unquoted value, where a quote (`"a" # c`) is one the tool does not read. */
const UNQUOTED_COMPUTED = /[$\\"']/;
/** The start of an unquoted value's comment: a `#` after a blank. */
const COMMENT_START = /\s#/;
/** A value that is one reference: `$NAME` or `${NAME}`. */
const WHOLE_REFERENCE_RE = /^\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})$/;

/** One `env_file` of a service, as written. */
export interface EnvFileWrite {
  readonly service: string;
  readonly written: string;
}

/** The `env_file` paths of the services of a Compose file: a string, a list, or `path` items. */
export function envFileWrites(values: readonly DocumentValue[]): EnvFileWrite[] {
  return values.flatMap((value) => {
    const [top, service, key, item, itemKey] = value.place.head;
    const { length } = value.place.head;
    const isPath =
      length === 3 || (length === 4 && typeof item === "number") || itemKey === PATH_KEY;
    const isEnvFile = top === SERVICES_KEY && key === ENV_FILE_KEY && isPath && length <= 5;
    return isEnvFile && value.kind === "scalar" && typeof service === "string"
      ? [{ service, written: value.value }]
      : [];
  });
}

/**
 * A quoted value: its quote and text, up to the first closing quote, after which only a comment
 * may follow (`"--alphabetize" # c`); null for one that is not quoted, undefined for one that the
 * tool does not read. An escaped quote leaves a `\` in the text, which COMPUTED rejects.
 */
function quotedValue(trimmed: string): { quote: string; text: string } | null | undefined {
  const quote = trimmed.charAt(0);
  if (quote !== '"' && quote !== "'") {
    return null;
  }
  const close = trimmed.indexOf(quote, 1);
  const rest = close < 0 ? undefined : trimmed.slice(close + 1);
  const isEnd = rest === "" || (rest !== undefined && rest.search(COMMENT_START) === 0);
  return isEnd ? { quote, text: trimmed.slice(1, close) } : undefined;
}

/** The value of one line as Compose reads it, or undefined where it computes it. */
function lineValue(written: string): string | undefined {
  const trimmed = written.trim();
  const quoted = quotedValue(trimmed);
  if (quoted === null) {
    const comment = trimmed.search(COMMENT_START);
    const unquoted = comment < 0 ? trimmed : trimmed.slice(0, comment).trimEnd();
    return UNQUOTED_COMPUTED.test(unquoted) ? undefined : unquoted;
  }
  if (quoted === undefined || quoted.quote === "'") {
    return quoted?.text;
  }
  return COMPUTED.test(quoted.text) ? undefined : quoted.text;
}

/**
 * The value of a line that is one reference to a name an earlier line sets (`FLAGS=${BASE}`,
 * `FLAGS="$BASE"`): Compose fills it from that line's value. Undefined for any other line.
 */
function referencedValue(written: string, names: ReadonlyMap<string, LeftName>) {
  const trimmed = written.trim();
  const isQuoted = trimmed.length > 1 && trimmed.startsWith('"') && trimmed.endsWith('"');
  const inner = isQuoted ? trimmed.slice(1, -1) : trimmed;
  const name = WHOLE_REFERENCE_RE.exec(inner)?.[1] ?? WHOLE_REFERENCE_RE.exec(inner)?.[2];
  return name === undefined ? undefined : names.get(name)?.values;
}

/** The names an env file sets, or undefined for a line the tool does not read. */
export function envFileNames(text: string): Map<string, LeftName> | undefined {
  const names = new Map<string, LeftName>();
  for (const line of text.split(/\r?\n/)) {
    const match = ENV_LINE.exec(line);
    if (match === null) {
      if (!COMMENT_LINE.test(line)) {
        return undefined;
      }
      continue;
    }
    const [, name = "", written = ""] = match;
    const value = lineValue(written);
    const values = value === undefined ? referencedValue(written, names) : [value];
    names.set(name, { name, values, isWhole: true });
  }
  return names;
}

/** A service's values, and the names its own `environment` sets, which win over its env files. */
interface ServiceValues {
  readonly values: DocumentString[];
  readonly environment: Set<string>;
}

/** The values of each service of a Compose file, in one pass. */
function servicesOf(values: readonly DocumentValue[]): Map<string, ServiceValues> {
  const services = new Map<string, ServiceValues>();
  for (const value of values) {
    const [top, service, key, entry] = value.place.head;
    if (top !== SERVICES_KEY || typeof service !== "string" || value.kind !== "scalar") {
      continue;
    }
    const found = services.get(service) ?? { values: [], environment: new Set<string>() };
    services.set(service, found);
    found.values.push(value);
    if (ENVIRONMENT_KEYS.has(String(key))) {
      found.environment.add(
        typeof entry === "string" ? entry : (value.value.split("=", 1)[0] ?? ""),
      );
    }
  }
  return services;
}

/** What sets a service's environment: the `env_file`s it writes, and its image's Dockerfile. */
interface ServiceStart {
  readonly writes: readonly string[];
  readonly image?: ServiceDockerfile;
}

/**
 * What the services' env files leave at the start of their commands. Each file is read once,
 * and services with the same files and `environment` names share one start, so many services
 * of one large file cost the file once.
 */
class EnvFileStarts {
  private readonly files = new Map<string, Map<string, LeftName> | undefined>();
  private readonly starts = new Map<string, PriorShell>();

  private readonly readFile: ReadFile;

  constructor(readFile: ReadFile) {
    this.readFile = readFile;
  }

  /** The start of a service with `writes` and `environment`; any name for a file not read. */
  startOf(service: ServiceStart, environment: ReadonlySet<string>): PriorShell {
    const key = JSON.stringify([service, [...environment].sort()]);
    const known = this.starts.get(key);
    if (known !== undefined) {
      return known;
    }
    const start = this.read(service, environment);
    this.starts.set(key, start);
    return start;
  }

  private read({ writes, image }: ServiceStart, environment: ReadonlySet<string>): PriorShell {
    const own = new Map(image === undefined ? [] : this.imageNamesOf(image));
    for (const written of writes) {
      const names = this.namesOf(written);
      if (names === undefined) {
        return { names: undefined, isFolderChanged: false };
      }
      for (const [name, left] of names) {
        own.set(name, left);
      }
    }
    const kept = new Map([...own].filter(([name]) => !environment.has(name)));
    return { names: PriorNames.after(kept), isFolderChanged: false };
  }

  /** The `ENV` names of a service's image; none for a Dockerfile the tool does not read. */
  private imageNamesOf(image: ServiceDockerfile): Map<string, LeftName> {
    if (image.kind === "inline") {
      return imageEnvironment(image.text, image.target);
    }
    const read = this.readFile(image.written);
    return read?.kind === "read" ? imageEnvironment(read.text, image.target) : new Map();
  }

  private namesOf(written: string): Map<string, LeftName> | undefined {
    if (!this.files.has(written)) {
      const read = this.readFile(written);
      this.files.set(written, read?.kind === "read" ? envFileNames(read.text) : undefined);
    }
    return this.files.get(written);
  }
}

/** The services of Compose files, whose commands start with what their env files set. */
export const COMPOSE_ENV_FILE_SHELLS: JobShells = {
  priorsOf: (values, _shellTextOf, readFile): ValuePriors => {
    const priors = new PriorsByValue();
    const writes = new Map<string, string[]>();
    for (const { service, written } of envFileWrites(values)) {
      writes.set(service, [...(writes.get(service) ?? []), written]);
    }
    const starts = new EnvFileStarts(readFile);
    const images = serviceDockerfiles(values);
    for (const [service, own] of servicesOf(values)) {
      const files = writes.get(service);
      const image = images.get(service);
      const parts = { writes: files ?? [], ...(image === undefined ? {} : { image }) };
      const isSet = files !== undefined || image !== undefined;
      const start = isSet ? starts.startOf(parts, own.environment) : undefined;
      for (const value of start === undefined ? [] : own.values) {
        priors.add(value, start);
      }
    }
    return priors.found();
  },
};
