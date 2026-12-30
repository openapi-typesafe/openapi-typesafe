import { JUSTFILE_NAMES } from "../domain/just-modules.js";

/** The names of the files the migration reads, as the tools that own them look for them. */

export const SHELL_EXTENSIONS: ReadonlySet<string> = new Set([".sh", ".bash", ".zsh"]);
export const MAKEFILE_EXTENSION = ".mk";
export const YAML_EXTENSIONS: ReadonlySet<string> = new Set([".yml", ".yaml"]);
/** Makefiles, justfiles and Dockerfiles, by the names make, just and docker look for. */
export const MAKEFILE_NAMES: ReadonlySet<string> = new Set(["Makefile", "makefile", "GNUmakefile"]);
/** The files that justfiles import (`import 'ci.just'`), whose recipes run as theirs. */
const JUST_IMPORT_EXTENSION = ".just";
/** Whether a file holds recipes of just: a justfile, or one that a justfile may import. */
export const holdsRecipes = (path: string): boolean =>
  JUSTFILE_NAMES.includes(baseName(path)) || path.endsWith(JUST_IMPORT_EXTENSION);
export const DOCKERFILE_NAMES: ReadonlySet<string> = new Set(["Dockerfile", "Containerfile"]);
/**
 * The names a Dockerfile goes by beside its own (round 20): `Dockerfile.dev`, `gen.Dockerfile`,
 * as `docker build -f` and Compose `build.dockerfile` name them. A doc about one (`.md`,
 * `.txt`) is no Dockerfile.
 */
const DOCKERFILE_NAME_RE =
  /^(?:(?:Dockerfile|Containerfile)\.[\w.-]+|[\w.-]+\.(?:Dockerfile|Containerfile|dockerfile))$/;
const DOC_SUFFIX_RE = /\.(?:md|txt|rst|adoc)$/i;

/** Whether a file name is a Dockerfile's (above). */
export const isDockerfileName = (name: string): boolean =>
  DOCKERFILE_NAMES.has(name) || (DOCKERFILE_NAME_RE.test(name) && !DOC_SUFFIX_RE.test(name));
/** Git hooks that husky runs; `.husky/_/` holds husky's own generated scripts. */
export const HUSKY_FOLDER = ".husky/";
export const HUSKY_INTERNALS = ".husky/_/";
export const NX_PROJECT_FILE = "project.json";
export const NX_WORKSPACE_FILE = "nx.json";
/** Jest's config in JSON; `jest.config.js` and the other scripts are source files. */
export const JEST_JSON_CONFIG_FILE = "jest.config.json";
/** The names Task looks for, `.dist` ones included. */
export const TASKFILE_NAMES: ReadonlySet<string> = new Set(
  ["Taskfile", "taskfile", "Taskfile.dist", "taskfile.dist"].flatMap((name) => [
    `${name}.yml`,
    `${name}.yaml`,
  ]),
);
export const PRE_COMMIT_FILES: ReadonlySet<string> = new Set([
  ".pre-commit-config.yaml",
  ".pre-commit-config.yml",
]);
/** lint-staged reads `.lintstagedrc` as JSON or YAML; YAML reads both. */
export const LINT_STAGED_YAML_FILES: ReadonlySet<string> = new Set([
  ".lintstagedrc",
  ".lintstagedrc.yaml",
  ".lintstagedrc.yml",
]);
export const LINT_STAGED_JSON_FILE = ".lintstagedrc.json";
export const SIMPLE_GIT_HOOKS_FILES: ReadonlySet<string> = new Set([
  ".simple-git-hooks.json",
  "simple-git-hooks.json",
]);
export const DENO_CONFIG_FILES: ReadonlySet<string> = new Set(["deno.json", "deno.jsonc"]);
/** Deno reads its import map from its config, or from a file that the config names. */
export const IMPORT_MAP_FILE = "import_map.json";
export const DEPENDABOT_FILES: ReadonlySet<string> = new Set([
  ".github/dependabot.yml",
  ".github/dependabot.yaml",
]);
/** Whether a path is a Dependabot config, at the root or in a nested project. */
export const isDependabotConfig = (path: string): boolean =>
  [...DEPENDABOT_FILES].some((file) => path === file || path.endsWith(`/${file}`));
export const WORKSPACE_FILE = "pnpm-workspace.yaml";
export const YARNRC_FILE_NAME = ".yarnrc.yml";
/** pnpm reads a manifest from `package.yaml` too. */
export const YAML_MANIFEST_FILES: ReadonlySet<string> = new Set(["package.yaml", "package.yml"]);
/** pnpm also reads a manifest from `package.json5`, a format the tool reports but does not read. */
export const JSON5_MANIFEST_FILE = "package.json5";
export const MANIFEST_FILE = "package.json";
/**
 * TypeScript's project configs by the names tsc and editors look for: `tsconfig.json`,
 * `jsconfig.json`, and the `tsconfig.build.json` kind that `--project` and `extends` name.
 */
export const PROJECT_CONFIG_NAME = /^[jt]sconfig(\.[^/]+)?\.json$/;
/** The package manager writes these again on install; their entries are not commands. */
export const LOCK_FILES: ReadonlySet<string> = new Set(["pnpm-lock.yaml", "yarn.lock", "bun.lock"]);

/**
 * CI configs by the names and folders their services read: a top-level `openapi:` there is a job
 * (GitLab names jobs freely), never an API description.
 */
const CI_CONFIG_FILES: ReadonlySet<string> = new Set([
  ".gitlab-ci.yml",
  ".gitlab-ci.yaml",
  "bitbucket-pipelines.yml",
  ".drone.yml",
  ".woodpecker.yml",
  ".travis.yml",
]);
const CI_CONFIG_FOLDERS: readonly string[] = [
  ".github/workflows/",
  ".gitea/workflows/",
  ".forgejo/workflows/",
  ".circleci/",
  ".gitlab/",
  ".woodpecker/",
];
const FOLDER_SEPARATOR = "/";

/** Whether a path is in a folder of that name, also in a nested project. */
export const isInFolder = (path: string, folder: string): boolean =>
  path.startsWith(folder) || path.includes(`${FOLDER_SEPARATOR}${folder}`);

/**
 * Azure Pipelines files by the names projects give them: `azure-pipelines.yml`, a named one
 * (`ci.azure-pipelines.yml`, `azure-pipelines-release.yaml`), and any file in `.azure-pipelines/`
 * or `.azuredevops/`. Azure reads the file a pipeline names, whatever its name.
 */
const AZURE_PIPELINES_FOLDERS: readonly string[] = [".azure-pipelines/", ".azuredevops/"];
const AZURE_PIPELINES = "azure-pipelines";
const AZURE_NAME_SEPARATORS: ReadonlySet<string> = new Set([".", "-"]);
const YAML_ENDINGS: readonly string[] = [".yml", ".yaml"];
/** A named part needs one character or more past its separator: `x.azure-pipelines`. */
const NAMED_PART_MIN_LENGTH = 2;

/** Whether `azure-pipelines` at `at` of a name without its ending is the whole name or a part. */
function isAzurePart(stem: string, at: number): boolean {
  const end = at + AZURE_PIPELINES.length;
  const isStart =
    at === 0 || (at >= NAMED_PART_MIN_LENGTH && AZURE_NAME_SEPARATORS.has(stem.charAt(at - 1)));
  const isEnd =
    end === stem.length ||
    (stem.length >= end + NAMED_PART_MIN_LENGTH && AZURE_NAME_SEPARATORS.has(stem.charAt(end)));
  return isStart && isEnd;
}

/**
 * Whether a file name is an Azure Pipelines name. Each `azure-pipelines` of the name is looked
 * at once: the regular expression it replaces (`^(?:[^/]+[.-])?azure-pipelines(?:[.-][^/]+)?
 * \.ya?ml$`) tried every length of the named part, which grows with the square of the name.
 */
function isAzurePipelinesName(name: string): boolean {
  const ending = YAML_ENDINGS.find((candidate) => name.endsWith(candidate));
  const stem = ending === undefined ? "" : name.slice(0, -ending.length);
  for (
    let at = stem.indexOf(AZURE_PIPELINES);
    at !== -1;
    at = stem.indexOf(AZURE_PIPELINES, at + 1)
  ) {
    if (isAzurePart(stem, at)) {
      return true;
    }
  }
  return false;
}

export function isAzurePipelinesFile(path: string): boolean {
  const isInAzureFolder = AZURE_PIPELINES_FOLDERS.some((folder) => isInFolder(path, folder));
  return isAzurePipelinesName(baseName(path)) || isInAzureFolder;
}

/** Whether a path is a CI config, also in a nested project (`apps/api/.gitlab-ci.yml`). */
export function isCiConfigFile(path: string): boolean {
  const inFolder = (folder: string): boolean => isInFolder(path, folder);
  const isNamed = CI_CONFIG_FILES.has(baseName(path)) || isAzurePipelinesFile(path);
  return isNamed || CI_CONFIG_FOLDERS.some(inFolder);
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function extensionOf(path: string): string {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot);
}

const isHuskyHook = (path: string): boolean =>
  (path.startsWith(HUSKY_FOLDER) || path.includes(`/${HUSKY_FOLDER}`)) &&
  !path.includes(HUSKY_INTERNALS);

/** The file direnv sources into the shell of a folder: a shell script whatever its name. */
const DIRENV_FILE = ".envrc";

/**
 * Whether a path is a shell script by its name: a `.sh` file, a git hook that husky runs, or
 * a direnv `.envrc`.
 */
export const isShellScriptPath = (path: string): boolean =>
  SHELL_EXTENSIONS.has(extensionOf(path)) || isHuskyHook(path) || baseName(path) === DIRENV_FILE;

/** The mark of a whole-line comment in shell, Python, Ruby, Perl and YAML. */
export const HASH_COMMENT = "#";
/**
 * The other files whose whole-line comments start with `#`. A YAML comment line, and a `#` line
 * of a block that a shell or Python runs, run nothing.
 */
const HASH_COMMENT_EXTENSIONS: ReadonlySet<string> = new Set([
  ...[".py", ".pyw", ".rb", ".pl", ".yml", ".yaml"],
]);

/** The mark of a whole-line comment in a file by its name, where its language is known. */
export const commentMarkOf = (path: string): string | undefined =>
  isShellScriptPath(path) || HASH_COMMENT_EXTENSIONS.has(extensionOf(path))
    ? HASH_COMMENT
    : undefined;

/** The name of a dotenv file, and the start of the names of its variants (`.env.local`). */
const DOTENV_FILE = ".env";
const DOTENV_VARIANT_PREFIX = ".env.";

/**
 * Whether a path is a dotenv file (`.env`, `.env.local`): data that dotenv, Docker or Compose
 * read whole, read as shell only where a shell sources it (dotenv-migration.ts).
 */
export const isDotenvPath = (path: string): boolean =>
  baseName(path) === DOTENV_FILE || baseName(path).startsWith(DOTENV_VARIANT_PREFIX);

/** Whether a path names a Makefile: `Makefile`, `makefile`, `GNUmakefile` or a `.mk` file. */
export const isMakefilePath = (path: string): boolean =>
  MAKEFILE_NAMES.has(baseName(path)) || extensionOf(path) === MAKEFILE_EXTENSION;

/**
 * Whether the lines of a file, beside a shell file's, are commands: the recipes and instructions
 * of a justfile, a Makefile or a Dockerfile, and the scripts of a manifest. The lines of any
 * other file only show the commands that no reader of the file takes for a run.
 */
export const holdsCommandLines = (path: string): boolean =>
  baseName(path) === MANIFEST_FILE ||
  holdsRecipes(path) ||
  isMakefilePath(path) ||
  isDockerfileName(baseName(path));
