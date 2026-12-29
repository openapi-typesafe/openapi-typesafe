import { HostTextCalls } from "../domain/call-graph/host-text-calls.js";
import type { DocumentString } from "../domain/config-documents.js";
import { HEAD_KEYS } from "../domain/config-tree.js";
import { execWordsLine } from "../domain/file-command-texts.js";
import { folderFrom } from "../domain/github-env-scripts.js";
import { type CodeFile, codeTexts } from "../domain/host-code-texts.js";
import type { HostText } from "../domain/host-command-texts.js";
import { hookScripts } from "../domain/pre-commit-migration.js";
import { sourceOffset } from "../domain/source/source-map.js";
import {
  baseName,
  DENO_CONFIG_FILES,
  extensionOf,
  LINT_STAGED_JSON_FILE,
  LINT_STAGED_YAML_FILES,
  MANIFEST_FILE,
  NX_PROJECT_FILE,
  NX_WORKSPACE_FILE,
  PRE_COMMIT_FILES,
  SIMPLE_GIT_HOOKS_FILES,
  TASKFILE_NAMES,
  YAML_EXTENSIONS,
} from "./project-file-names.js";
import { readingFile } from "./tool-bugs.js";
import type { CiCallers } from "./yaml-callers-reach.js";
import { isComposeFile } from "./yaml-file-kinds.js";

/**
 * The files of other languages that hold shell texts (docs/architecture/migrate-call-graph.md,
 * "One reading of a host file"), by their names, and how each is read. The command index and the
 * call graph ask for the same texts of a file, which is read once.
 */

const PATH_SEPARATOR = "/";
const PATH_KEY_SEPARATOR = "\u0000";
const WORKING_DIRECTORY = "working-directory";
const JOB_PATH_LENGTH = 2;
const DEFAULTS_RUN = ["defaults", "run", WORKING_DIRECTORY];
const TASKS_RE = /(?:^|\/)\.vscode\/tasks\.json$/;
/** The JSON files whose commands have keys of their own, and those whose every string is one. */
const JSON_CONFIGS: ReadonlySet<string> = new Set([
  ...[MANIFEST_FILE, NX_PROJECT_FILE, NX_WORKSPACE_FILE, ...DENO_CONFIG_FILES],
]);
const JSON_TABLES: ReadonlySet<string> = new Set([
  LINT_STAGED_JSON_FILE,
  ...SIMPLE_GIT_HOOKS_FILES,
]);
const SLASH_COMMENTS = { hasHashComments: false, hasSlashComments: true };
const HASH_COMMENTS = { hasHashComments: true, hasSlashComments: false };
/** A key of a command: a YAML file with none (most API descriptions) is not parsed for one. */
const YAML_COMMAND_RE =
  /(?:run|script|sh|powershell|entry|entrypoint|install|cmds?|commands?)["']?[ \t]*:/;

const folderOf = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf(PATH_SEPARATOR), 0));

const isYamlFile = (path: string): boolean =>
  YAML_EXTENSIONS.has(extensionOf(path)) || LINT_STAGED_YAML_FILES.has(baseName(path));

/** The programs whose comments start with `//`, and those where `#` starts one. */
const SLASH_CODE_EXTENSIONS: ReadonlySet<string> = new Set([
  ...[".js", ".cjs", ".mjs", ".jsx", ".ts", ".cts", ".mts", ".tsx", ".json5", ".jenkinsfile"],
  ...[".groovy", ".gradle", ".kt", ".kts", ".go", ".java", ".cs", ".php", ".swift", ".rs"],
]);
const HASH_CODE_EXTENSIONS: ReadonlySet<string> = new Set([
  ...[".py", ".pyw", ".rb", ".rake", ".toml", ".bzl", ".star", ".bazel", ".pl", ".ex", ".exs"],
]);
const HASH_CODE_FILES: ReadonlySet<string> = new Set([
  ...["Rakefile", "Tiltfile", "Fastfile", "Snakefile", "BUILD", "WORKSPACE"],
]);
const JENKINSFILE = "Jenkinsfile";

const isSlashCode = (path: string): boolean =>
  SLASH_CODE_EXTENSIONS.has(extensionOf(path)) || baseName(path).startsWith(JENKINSFILE);
const isHashCode = (path: string): boolean =>
  HASH_CODE_EXTENSIONS.has(extensionOf(path)) || HASH_CODE_FILES.has(baseName(path));

/** Whether a file is a program, or data in the syntax of one (TOML), and no config of commands. */
export const isProgramFile = (path: string): boolean => isSlashCode(path) || isHashCode(path);

/** How the code reader reads a file, or undefined for a file it does not read. */
function codeFileOf(path: string): CodeFile | undefined {
  const name = baseName(path);
  const isTable = JSON_TABLES.has(name);
  const isConfig = isTable || JSON_CONFIGS.has(name) || TASKS_RE.test(path);
  if (!isConfig && !isProgramFile(path)) {
    return undefined;
  }
  const language = isHashCode(path) ? HASH_COMMENTS : SLASH_COMMENTS;
  return { language, isTable, isManifest: name === MANIFEST_FILE };
}

/**
 * A program that runs what the project defines, and a call or a key that runs a command: a
 * source file without both holds no command for the index, and most sources have neither.
 */
const RUNNER_RE =
  /\b(?:npm|pnpm|yarn|bun|node|just|g?make|docker|podman|[a-z]*sh|source|run-[sp]|turbo|nx)\b/;
const RUN_RE =
  /(?:exec|spawn|open|system|run|call|output|sh|bat|cmd|command|entry|\$)\w{0,5}["'`]?\s*[(`'":=]/i;

/** Whether the command index has to read the texts of a file (above). */
export const mayRunCommands = (path: string, text: string): boolean =>
  !isProgramFile(path) || (RUNNER_RE.test(text) && RUN_RE.test(text));

/** Whether a project file may hold shell texts that this module reads. */
export const isHostFile = (path: string): boolean =>
  isYamlFile(path) || codeFileOf(path) !== undefined;

/** A folder that a `working-directory` names from the project root, or undefined. */
function namedFolder(written: string | undefined): string | undefined {
  return written === undefined ? "" : folderFrom("", written);
}

const keyOf = (keys: readonly (string | number)[]): string => keys.join(PATH_KEY_SEPARATOR);

/**
 * The folder a CI command string runs in: its step's (a `working-directory` beside it), its
 * job's or the workflow's default. The places are read by their parent and their first keys,
 * never by their whole key path: a string nested N levels deep (a chain of aliased lists) would
 * build a path of N keys for each of N strings.
 */
function yamlFolders(strings: readonly DocumentString[]) {
  const named = strings.filter(({ place }) => place.key === WORKING_DIRECTORY);
  const besides = new Map(named.map(({ place, value }) => [place.parent, value]));
  const byHead = new Map(named.map(({ place, value }) => [keyOf(place.head), value]));
  const at = (...keys: (string | number)[]) =>
    keys.length > HEAD_KEYS ? undefined : byHead.get(keyOf(keys));
  return ({ place }: DocumentString): string | undefined =>
    namedFolder(
      (place.parent === undefined ? undefined : besides.get(place.parent)) ??
        at(...place.head.slice(0, JOB_PATH_LENGTH), ...DEFAULTS_RUN) ??
        at(...DEFAULTS_RUN),
    );
}

/**
 * The command strings of a Compose file, the items of one exec-form list together (ADR-048,
 * nineteenth review): `command: ["make", "gen", "V0=x"]` runs one command of those words, not a
 * command per item. A string that is no list item is a command of its own.
 */
function execFormGroups(commands: readonly DocumentString[]) {
  const groups = new Map<object, { items: DocumentString[]; isList: boolean }>();
  for (const one of commands) {
    const list = typeof one.place.key === "number" ? one.place.parent : undefined;
    const key: object = list ?? one;
    const group = groups.get(key) ?? { items: [], isList: list !== undefined };
    groups.set(key, group);
    group.items.push(one);
  }
  return [...groups.values()];
}

/** The shell texts of the hooks of a pre-commit config: each entry with its args. */
const hookTexts = (text: string, strings: readonly DocumentString[]): HostText[] =>
  hookScripts(text, strings).map(({ script }) => {
    const offsetOf = (index: number) => sourceOffset(script.map, index);
    return { offset: offsetOf(0), text: script.text, folder: "", offsetOf, isShown: false };
  });

/**
 * The shell texts of a YAML file: its command strings, each in the folder its step or job names;
 * a Taskfile's in its own folder, where task runs them.
 */
function yamlTexts(path: string, text: string, ciCallers: CiCallers | undefined): HostText[] {
  const { strings, commands } = ciCallers?.commandStrings(path, text) ?? NO_STRINGS;
  if (PRE_COMMIT_FILES.has(baseName(path))) {
    return hookTexts(text, strings);
  }
  const named = yamlFolders(strings);
  const folderAt = TASKFILE_NAMES.has(baseName(path)) ? () => folderOf(path) : named;
  const run = LINT_STAGED_YAML_FILES.has(baseName(path)) ? strings : commands;
  const groups = isComposeFile(path)
    ? execFormGroups(run)
    : run.map((one) => ({ items: [one], isList: false }));
  return groups.flatMap(({ items, isList }) => {
    const [first] = items;
    const words = items.map((one) => one.value);
    const line = isList ? execWordsLine(words) : first?.value;
    return first === undefined || line === undefined
      ? []
      : [{ offset: first.content.start, text: line, folder: folderAt(first), isShown: false }];
  });
}

const NO_STRINGS = { strings: [], commands: [] };

/** The shell texts of the host files of a project, each file read once. */
export class HostFiles {
  private readonly ciCallers: CiCallers | undefined;
  private readonly known = new Map<string, readonly HostText[]>();
  private readonly calls = new Map<string, HostTextCalls>();

  constructor(ciCallers: CiCallers | undefined) {
    this.ciCallers = ciCallers;
  }

  /** The shell texts of the file at `path`; none for a file this module does not read. */
  textsOf(path: string, text: string): readonly HostText[] {
    const known = this.known.get(path) ?? readingFile(path, () => this.read(path, text));
    this.known.set(path, known);
    return known;
  }

  /** The calls of scripts and functions in the texts that a file runs. */
  callsIn(path: string, text: string): HostTextCalls {
    const calls =
      this.calls.get(path) ??
      readingFile(path, () => {
        const run = this.textsOf(path, text).filter(({ isShown }) => !isShown);
        return new HostTextCalls(path, text, run);
      });
    this.calls.set(path, calls);
    return calls;
  }

  private read(path: string, text: string): readonly HostText[] {
    const code = codeFileOf(path);
    if (code !== undefined) {
      return codeTexts(text, code);
    }
    const isTable = LINT_STAGED_YAML_FILES.has(baseName(path));
    return isYamlFile(path) && (isTable || YAML_COMMAND_RE.test(text))
      ? yamlTexts(path, text, this.ciCallers)
      : [];
  }
}
