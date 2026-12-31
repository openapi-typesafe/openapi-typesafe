import { isMap } from "../domain/config-documents.js";
import type { ConfigNameStep } from "../domain/config-name-step.js";
import { isAtOrAbove, type ManifestDeclarations } from "../domain/declared-packages.js";
import { toolFieldValues } from "../domain/manifest-tool-fields.js";
import { lineLocator } from "../domain/text-lines.js";
import { isNonRunFile, isStructuredFile, nonCommandLines } from "./non-run-files.js";
import type { DocumentReaders } from "./ports.js";
import {
  baseName,
  DENO_CONFIG_FILES,
  IMPORT_MAP_FILE,
  isDependabotConfig,
  JEST_JSON_CONFIG_FILE,
  JSON5_MANIFEST_FILE,
  LOCK_FILES,
  MANIFEST_FILE,
  WORKSPACE_FILE,
  YAML_MANIFEST_FILES,
  YARNRC_FILE_NAME,
} from "./project-file-names.js";

/**
 * Old package names in the configs of tools (ADR-048, "Configs of tools"): a lint rule that bans
 * an import, or an ignore entry of a dependency check, stops working without a word once the
 * package has a new name. The tool does not edit them, since only the project knows what a rule is
 * for: the file gets one step with the lines.
 *
 * A file is the config of a tool by what the file itself says, not by a list of tools: it names its
 * JSON Schema (`$schema`), or has a config's name (`.oxlintrc.json`, `knip.config.json`), or the
 * name of a package that a manifest at or above it declares (`biome.json` and `@biomejs/biome`).
 * In a manifest it is each field of a tool (manifest-tool-fields.ts). Other data files that name a
 * package (a license list, a dependency report, a lockfile) configure nothing.
 */

/** A planned file: its path and its final text. */
export interface ConfigText {
  readonly path: string;
  readonly text: string;
}

/** What tells the configs of a project, and whether a line's name has a step already. */
export interface ConfigNameContext {
  readonly readers: DocumentReaders;
  readonly manifests: readonly ManifestDeclarations[];
  readonly hasStep: (line: number, name: string) => boolean;
}

/** The files whose package names the migration itself renames or reports. */
const MIGRATED_FILES: ReadonlySet<string> = new Set([
  ...[MANIFEST_FILE, JSON5_MANIFEST_FILE, ...YAML_MANIFEST_FILES, ...LOCK_FILES],
  ...[WORKSPACE_FILE, YARNRC_FILE_NAME, JEST_JSON_CONFIG_FILE, IMPORT_MAP_FILE],
  ...DENO_CONFIG_FILES,
]);
/** `"$schema": "…"`, also as YAML, TOML and the comment of the YAML language server write it. */
const SCHEMA_RE = /\$schema["']?\s*[:=]\s*["']?([^\s"']+)/;
/** The host of the drafts: such a file is a JSON Schema itself. */
const JSON_SCHEMA_HOST = "json-schema.org";
/** What stands before the host of a URL, and what ends the host. */
const URL_START_RE = /^(?:https?:)?\/\//;
const HOST_END_RE = /[/#?:]/;
const CONFIG_NAME_RE = /^\.\w[\w-]*rc(?:\.\w+)?$|\.config\.\w+$/;
const PATH_SEPARATOR = "/";
const NAME_SEPARATOR = ".";
const NEWLINE = "\n";

/** `biome` of `biome.json` and of `.biome.jsonc`. */
const stemOf = (name: string): string =>
  name.split(NAME_SEPARATOR).find((part) => part !== "") ?? "";

/** Whether a manifest at or above a file declares a package of the file's name. */
function isNamedAfterPackage(path: string, manifests: readonly ManifestDeclarations[]): boolean {
  const stem = stemOf(baseName(path));
  return manifests.some(
    (manifest) =>
      isAtOrAbove(manifest.path, path) &&
      [...(manifest.names ?? [])].some((name) => name.split(PATH_SEPARATOR).at(-1) === stem),
  );
}

/** Whether a `$schema` is a draft of JSON Schema, whose host may be written without a scheme. */
const isSchemaDraft = (schema: string): boolean =>
  schema.replace(URL_START_RE, "").split(HOST_END_RE)[0] === JSON_SCHEMA_HOST;

/** Whether a file is the config of a tool (above). */
function isToolConfig({ path, text }: ConfigText, manifests: readonly ManifestDeclarations[]) {
  const name = baseName(path);
  if (
    MIGRATED_FILES.has(name) ||
    isDependabotConfig(path) ||
    !isStructuredFile(path) ||
    isNonRunFile(path, text)
  ) {
    return false;
  }
  const schema = SCHEMA_RE.exec(text)?.[1];
  return (
    (schema !== undefined && !isSchemaDraft(schema)) ||
    CONFIG_NAME_RE.test(name) ||
    isNamedAfterPackage(path, manifests)
  );
}

/** The names of PACKAGE_RENAMES, each as a whole. */
const OLD_NAMES_RE = /openapi-(?:typescript(?:-helpers)?|fetch|react-query)/g;
/** What stands right before a package name that starts a value or a part of a pattern. */
const NAME_START_RE = /["'`(|^!*=:[{,]$|node_modules\/$/;
/** What stands before the blanks before a value with no quotes, as YAML and INI write it. */
const PLAIN_START_RE = /[-:=[{,]$/;
/** What ends a package name: the end of its value, a comment, a path, a version or a pattern. */
const NAME_END_RE = /^(?:["'`\]},/@$*)|\\]|:?\s*$|:\s|\s+#)/;

/** Whether the text at `at` is a package name of its own, not a word of prose or another name. */
function isPackageAt(line: string, at: number, name: string): boolean {
  const before = line.slice(0, at);
  const plain = before.trimEnd();
  const isStart =
    plain.length === before.length && plain !== ""
      ? NAME_START_RE.test(before)
      : plain === "" || PLAIN_START_RE.test(plain);
  return isStart && NAME_END_RE.test(line.slice(at + name.length));
}

/** The old packages that a line of a config names. */
const namesIn = (line: string): string[] =>
  [...line.matchAll(OLD_NAMES_RE)].flatMap(({ 0: name, index }) =>
    isPackageAt(line, index, name) ? [name] : [],
  );

/** A part of a file that configures a tool: its text and the line it starts at. */
interface ConfigPart {
  readonly text: string;
  readonly line: number;
}

/** The parts of a file that configure tools: the file, or the tool fields of a manifest. */
function configParts(file: ConfigText, { readers, manifests }: ConfigNameContext): ConfigPart[] {
  const { path, text } = file;
  const name = baseName(path);
  const reader = name === MANIFEST_FILE ? readers.json : readers.yaml;
  if (name !== MANIFEST_FILE && !YAML_MANIFEST_FILES.has(name)) {
    return isToolConfig(file, manifests) ? [{ text, line: 1 }] : [];
  }
  const read = reader.read(text);
  const lineAt = lineLocator(text);
  const documents = read.kind === "read" ? read.documents.filter(isMap) : [];
  return documents
    .flatMap(toolFieldValues)
    .map(({ start, end }) => ({ text: text.slice(start, end), line: lineAt(start) }));
}

/** The step at the old packages that the configs of tools in a file name, or none (above). */
export function configNameSteps(file: ConfigText, context: ConfigNameContext): ConfigNameStep[] {
  if (file.text.search(OLD_NAMES_RE) === -1) {
    return [];
  }
  const comments = nonCommandLines(file.path, file.text.split(NEWLINE));
  const found = configParts(file, context)
    .flatMap((part) =>
      part.text.split(NEWLINE).map((text, index) => ({ line: part.line + index, text })),
    )
    .filter(({ line }) => !comments.has(line - 1))
    .map(({ line, text }) => ({
      line,
      names: namesIn(text).filter((name) => !context.hasStep(line, name)),
    }))
    .filter(({ names }) => names.length > 0);
  const [first, ...more] = [...new Set(found.map(({ line }) => line))];
  if (first === undefined) {
    return [];
  }
  return [
    {
      kind: "config-names-package",
      location: `${file.path}:${first}`,
      names: [...new Set(found.flatMap(({ names }) => names))],
      ...(more.length === 0 ? {} : { alsoLines: more }),
    },
  ];
}
