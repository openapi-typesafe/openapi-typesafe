import { mayBeApiDescription } from "../domain/api-descriptions.js";
import { serviceDockerfiles } from "../domain/compose-builds.js";
import { ENV_FILE_KEY, envFileWrites } from "../domain/compose-env-files.js";
import { COMPOSE_DOTENV } from "../domain/compose-interpolation.js";
import {
  type DocumentString,
  type DocumentValue,
  isDocumentString,
} from "../domain/config-documents.js";
import { gitlabIncludedPaths } from "../domain/gitlab-include-patterns.js";
import { appendAll } from "../domain/list-append.js";
import { namesOriginalPackage } from "../domain/package-names.js";
import { listedReferences, referencedProjectPath } from "../domain/relative-references.js";
import type { SourcedRead } from "../domain/shell-policy/sourced-scripts.js";
import { yamlDocumentValues } from "../domain/yaml-alias-classes.js";
import {
  COMPOSE_FILE,
  DEFAULT_YAML_FILE,
  TASKFILE,
  type YamlCommandFile,
} from "../domain/yaml-environments.js";
import {
  generatorVariables,
  includedGeneratorVariables,
} from "../domain/yaml-generator-variables.js";
import { type IncludedFile, includedFiles, NO_INCLUDES } from "../domain/yaml-includes.js";
import {
  type ComposeFileReading,
  type ComposeReach,
  type ComposeSource,
  planComposeReach,
} from "./compose-file-sets.js";
import type { DocumentReaders, ProjectFiles } from "./ports.js";
import {
  baseName,
  extensionOf,
  isCiConfigFile,
  TASKFILE_NAMES,
  YAML_EXTENSIONS,
} from "./project-file-names.js";
import { readingFile, readingFileAsync } from "./tool-bugs.js";
import { yamlCommandFileFor } from "./yaml-file-kinds.js";

/**
 * What the YAML files of a project give the other files, read before any file is migrated: the
 * kind of each file that a Taskfile, a GitLab CI file or an Azure pipeline includes under another
 * name, the variables that YAML files set to the old generator, which the scripts their jobs run
 * may expand, those that reach each included file, whose includes may set them otherwise, and
 * the Compose services whose container another Compose file completes (compose-file-sets.ts).
 */
export interface YamlReach {
  readonly kinds: ReadonlyMap<string, YamlCommandFile>;
  readonly generatorVariables: ReadonlySet<string>;
  readonly includedVariables: ReadonlyMap<string, ReadonlySet<string>>;
  readonly compose: ComposeReach;
  /** The files that each Compose file's `env_file` keys name, read, by the path as written. */
  readonly envFiles: ReadonlyMap<string, ReadonlyMap<string, SourcedRead>>;
  /** The project files that a Compose `env_file` names: dotenv files whatever their name. */
  readonly envFilePaths: ReadonlySet<string>;
  /** The project files that a Compose `build` names: Dockerfiles whatever their name. */
  readonly dockerfilePaths: ReadonlySet<string>;
}

export const NO_YAML_REACH: YamlReach = {
  kinds: new Map(),
  generatorVariables: new Set(),
  includedVariables: new Map(),
  compose: { readings: new Map(), includedFiles: new Set(), links: [] },
  envFiles: new Map(),
  envFilePaths: new Set(),
  dockerfilePaths: new Set(),
};

/** The env files that the Compose file at `path` names, read; none for no Compose file. */
export const envFilesOf = (
  reach: YamlReach,
  path: string,
): { envFiles?: ReadonlyMap<string, SourcedRead> } => {
  const envFiles = reach.envFiles.get(path);
  return envFiles === undefined ? {} : { envFiles };
};

/** What the other Compose files of the project give the file at `path`; nothing for no file. */
export const composeReadingOf = (reach: YamlReach, path: string): Partial<ComposeFileReading> =>
  reach.compose.readings.get(path) ?? {};

/** The variables set to the generator that reach the file at `path` from the project. */
export const outsideVariablesOf = (reach: YamlReach, path: string): ReadonlySet<string> =>
  reach.includedVariables.get(path) ?? reach.generatorVariables;

interface ReachDependencies {
  readonly files: ProjectFiles;
  readonly readers: DocumentReaders;
}

/** The YAML command file kind of a path: the kind of the file that includes it, or its own. */
export const yamlKindOf = (reach: YamlReach, path: string): YamlCommandFile =>
  reach.kinds.get(path) ?? namedKindOf(path);

/** The kind of a path by its name, Taskfiles included. */
const namedKindOf = (path: string): YamlCommandFile =>
  TASKFILE_NAMES.has(baseName(path)) ? TASKFILE : yamlCommandFileFor(path);

/** The text of a listed file, or undefined when it cannot be read. */
async function textOf(path: string, { files }: ReachDependencies): Promise<string | undefined> {
  const read = await files.read(path);
  return read.kind === "read" ? read.text : undefined;
}

/** The strings of a YAML text of `kind` where they are used; none when it does not parse. */
function stringsOf(
  text: string | undefined,
  kind: YamlCommandFile,
  { readers }: ReachDependencies,
): DocumentString[] {
  return valuesOf(text, kind, { readers }).filter(isDocumentString);
}

/** The values of a YAML file of a kind, with its alias uses; none when it does not parse. */
function valuesOf(
  text: string | undefined,
  kind: YamlCommandFile,
  { readers }: Pick<ReachDependencies, "readers">,
): DocumentValue[] {
  const parsed = text === undefined ? undefined : readers.yaml.read(text);
  return parsed?.kind === "read" ? yamlDocumentValues(parsed.documents, kind) : [];
}

/** Words of a Compose file whose services may take values from other files. */
const VALUE_SOURCE_MARKS = [ENV_FILE_KEY, "$", "build"];
/** A top-level `include`, or an `extends` of a service, which may name another file. */
const LINK_KEY_RE = /^include\s*:|\bextends\b/m;

/** How the Compose planner reads the files of the project. */
function composeSource(paths: readonly string[], dependencies: ReachDependencies): ComposeSource {
  return {
    listed: new Set(paths),
    valuesOf: async (path) => {
      const text = await textOf(path, dependencies);
      return readingFile(path, () => valuesOf(text, COMPOSE_FILE, dependencies));
    },
    mayLink: async (path) => LINK_KEY_RE.test((await textOf(path, dependencies)) ?? ""),
  };
}

/** The Compose files of the project and what they give each other; included files get the kind. */
async function composeReach(
  paths: readonly string[],
  kinds: Map<string, YamlCommandFile>,
  dependencies: ReachDependencies,
): Promise<ComposeReach> {
  const composePaths = paths.filter((path) => namedKindOf(path).hasServices === true);
  const reach = await planComposeReach(composePaths, composeSource(paths, dependencies));
  for (const path of reach.includedFiles) {
    if (!kinds.has(path) && namedKindOf(path) === DEFAULT_YAML_FILE) {
      kinds.set(path, COMPOSE_FILE);
    }
  }
  return reach;
}

/** The files that includes name: the kind each gets, and the variables each include gives it. */
interface Inclusions {
  readonly kinds: Map<string, YamlCommandFile>;
  readonly variables: Map<string, ReadonlyMap<string, string>[]>;
}

/**
 * The kinds of the files that the files of `paths` include, followed through the files they
 * include in turn, and the variables of each include. A file that its name gives a kind keeps
 * it. Only the files of a kind that includes files are read, each once.
 */
async function inclusions(
  paths: readonly string[],
  dependencies: ReachDependencies,
): Promise<Inclusions> {
  const found: Inclusions = { kinds: new Map(), variables: new Map() };
  const pending = paths
    .map((path) => ({ path, kind: namedKindOf(path) }))
    .filter(({ kind }) => kind.includes !== NO_INCLUDES);
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { kind } = next;
    const text = await textOf(next.path, dependencies);
    const included = readingFile(next.path, () =>
      includedFiles(next.path, stringsOf(text, kind, dependencies), kind.includes),
    );
    for (const { path: pattern, variables } of included) {
      const recorded = (path: string) => recordInclude(found, { path, variables }, kind);
      appendAll(pending, gitlabIncludedPaths(pattern, paths).flatMap(recorded));
    }
  }
  return found;
}

/**
 * Records one file that an include of a file of `kind` names: its variables, and the kind of a
 * file that its name gives none, which is then read for its own includes.
 */
function recordInclude(found: Inclusions, file: IncludedFile, kind: YamlCommandFile) {
  const { path, variables } = file;
  found.variables.set(path, [...(found.variables.get(path) ?? []), variables]);
  if (found.kinds.has(path) || namedKindOf(path) !== DEFAULT_YAML_FILE) {
    return [];
  }
  found.kinds.set(path, kind);
  return [{ path, kind }];
}

/** Whether the variables of a YAML file are read: it names an old package, and it is no API. */
const isVariableSource = (path: string, text: string): boolean =>
  namesOriginalPackage(text) && (isCiConfigFile(path) || !mayBeApiDescription(text));

/** What the YAML files of `paths` give the other files of the project. */
export async function planYamlReach(
  paths: readonly string[],
  dependencies: ReachDependencies,
): Promise<YamlReach> {
  const yamlPaths = paths.filter((path) => YAML_EXTENSIONS.has(extensionOf(path)));
  const { kinds, variables } = await inclusions(yamlPaths, dependencies);
  const names = new Set<string>();
  for (const path of yamlPaths) {
    const text = await textOf(path, dependencies);
    if (text !== undefined && isVariableSource(path, text)) {
      const kind = kinds.get(path) ?? namedKindOf(path);
      const strings = readingFile(path, () => stringsOf(text, kind, dependencies));
      for (const name of readingFile(path, () => generatorVariables(strings, kind))) {
        names.add(name);
      }
    }
  }
  const includedVariables = new Map(
    [...variables].map(([path, sets]) => [path, includedGeneratorVariables(names, sets)]),
  );
  const compose = await composeReach(paths, kinds, dependencies);
  const [envFilePaths, dockerfilePaths] = [new Set<string>(), new Set<string>()];
  const reading = { dependencies, envFilePaths, dockerfilePaths };
  const envFiles = await composeEnvFiles(paths, kinds, reading);
  const reach = { kinds, generatorVariables: names, includedVariables, compose, envFiles };
  return { ...reach, envFilePaths, dockerfilePaths };
}

/** What reading a file that a Compose file names gave: listed, or on disk outside the listing. */
async function namedFileRead(
  from: string,
  written: string,
  listed: ReadonlySet<string>,
  { files }: ReachDependencies,
): Promise<SourcedRead> {
  const path = referencedProjectPath(from, written);
  if (path === undefined) {
    return { kind: "unknown" };
  }
  const read = listed.has(path) ? await files.read(path) : await files.readUnlisted(path);
  if (read.kind === "read" || read.kind === "missing") {
    return read.kind === "read" ? { kind: "read", text: read.text } : { kind: "missing" };
  }
  return { kind: "unknown" };
}

/** What reading the env files of Compose files needs, and the project files they name. */
interface EnvFileReading {
  readonly dependencies: ReachDependencies;
  readonly envFilePaths: Set<string>;
  readonly dockerfilePaths: Set<string>;
}

/** The env files of the project's Compose files, each Compose file's by the path as written. */
async function composeEnvFiles(
  paths: readonly string[],
  kinds: ReadonlyMap<string, YamlCommandFile>,
  reading: EnvFileReading,
): Promise<Map<string, Map<string, SourcedRead>>> {
  const { dependencies } = reading;
  const listed = new Set(paths);
  const found = new Map<string, Map<string, SourcedRead>>();
  const isCompose = (path: string) =>
    YAML_EXTENSIONS.has(extensionOf(path)) && (kinds.get(path) ?? namedKindOf(path)).hasServices;
  for (const path of paths.filter(isCompose)) {
    const text = await textOf(path, dependencies);
    if (text !== undefined && VALUE_SOURCE_MARKS.some((mark) => text.includes(mark))) {
      const reads = readingFileAsync(path, () => composeFileReads(path, text, listed, reading));
      found.set(path, await reads);
    }
  }
  return found;
}

/**
 * The files of a Compose file that give values: its `env_file`s, its images' Dockerfiles, and
 * the project's `.env`, which fills the references of the file itself (compose-interpolation.ts).
 */
async function composeFileReads(
  path: string,
  text: string,
  listed: ReadonlySet<string>,
  { dependencies, envFilePaths, dockerfilePaths }: EnvFileReading,
): Promise<Map<string, SourcedRead>> {
  const reads = new Map<string, SourcedRead>();
  const values = valuesOf(text, COMPOSE_FILE, dependencies);
  const writes = envFileWrites(values.filter(isDocumentString)).map((write) => write.written);
  const images = [...serviceDockerfiles(values).values()].flatMap((image) =>
    image.kind === "file" ? [image.written] : [],
  );
  // The files they name are dotenv files and Dockerfiles whatever their names (round 20).
  for (const one of listedReferences(path, writes, listed)) {
    envFilePaths.add(one);
  }
  for (const one of listedReferences(path, images, listed)) {
    dockerfilePaths.add(one);
  }
  const written = new Set([...writes, ...images, COMPOSE_DOTENV]);
  for (const file of written) {
    reads.set(file, await namedFileRead(path, file, listed, dependencies));
  }
  return reads;
}
