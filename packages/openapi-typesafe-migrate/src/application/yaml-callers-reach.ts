import type { DocumentString, DocumentValue } from "../domain/config-documents.js";
import { yamlDocumentValues } from "../domain/yaml-alias-classes.js";
import {
  type YamlCaller,
  type YamlCallerReading,
  yamlCallers,
  yamlCommandStrings,
  yamlSourcedPaths,
} from "../domain/yaml-callers.js";
import type { DocumentReaders } from "./ports.js";
import { extensionOf, YAML_EXTENSIONS } from "./project-file-names.js";
import { readingFile } from "./tool-bugs.js";
import { envFilesOf, outsideVariablesOf, type YamlReach, yamlKindOf } from "./yaml-file-reach.js";

/**
 * The commands of the project's YAML files that may source a file and call its functions
 * (domain/yaml-callers.ts), read as the migration reads the file: its kind, the names other
 * files set for it, and its Compose env files. Each file is parsed once.
 */

/** What the commands of the project's YAML files source and call. */
export interface CiCallers {
  /** Whether a path is a YAML file, which may hold such commands. */
  readonly isCiFile: (file: string) => boolean;
  /** The project files the commands of a YAML file source. */
  readonly sourced: (file: string, text: string) => readonly string[];
  /** The commands of a YAML file that name a segment; undefined where it names it otherwise. */
  readonly callers: (file: string, text: string, segment: string) => YamlCaller[] | undefined;
  /** The strings of a YAML file, and those that are shell commands; none for one unread. */
  readonly commandStrings: (file: string, text: string) => YamlCommandStrings;
}

/** The strings of a YAML file, and its command strings. */
export interface YamlCommandStrings {
  readonly strings: readonly DocumentString[];
  readonly commands: readonly DocumentString[];
}

const NO_STRINGS: YamlCommandStrings = { strings: [], commands: [] };

/** A YAML file, parsed, with how it is read. */
interface ParsedFile {
  readonly values: readonly DocumentValue[];
  readonly reading: YamlCallerReading;
}

/** The CI callers of the project's YAML files, as the plan of their reach reads them. */
export function ciCallersOf(reach: YamlReach, readers: DocumentReaders): CiCallers {
  const parsed = new Map<string, ParsedFile | undefined>();
  const isCiFile = (file: string) => YAML_EXTENSIONS.has(extensionOf(file));
  const parsedOf = (file: string, text: string): ParsedFile | undefined => {
    if (!parsed.has(file)) {
      const read = isCiFile(file) ? readers.yaml.read(text) : undefined;
      const kind = yamlKindOf(reach, file);
      const reading = {
        ...kind,
        outsideVariables: outsideVariablesOf(reach, file),
        ...envFilesOf(reach, file),
      };
      const values = read?.kind === "read" ? yamlDocumentValues(read.documents, kind) : undefined;
      parsed.set(file, values === undefined ? undefined : { values, reading });
    }
    return parsed.get(file);
  };
  return {
    isCiFile,
    sourced: (file, text) =>
      readingFile(file, () => {
        const found = parsedOf(file, text);
        return found === undefined ? [] : yamlSourcedPaths(found.values, found.reading);
      }),
    callers: (file, text, segment) =>
      readingFile(file, () => {
        const found = parsedOf(file, text);
        return found && yamlCallers(text, found.values, found.reading, segment);
      }),
    commandStrings: (file, text) =>
      readingFile(file, () => {
        const found = parsedOf(file, text);
        return found === undefined ? NO_STRINGS : yamlCommandStrings(found.values, found.reading);
      }),
  };
}
