import { HEALTHCHECK_TEST_KEY } from "./compose-healthchecks.js";
import {
  type AliasUseClasses,
  type DocumentValue,
  type TreeNode,
  usedDocumentValues,
} from "./config-documents.js";
import { PAIRED_KEYS } from "./paired-key-values.js";
import type { YamlCommandFile } from "./yaml-environments.js";
import { AZURE_TEMPLATE_KEY, GITLAB_INCLUDE_KEY, TASKFILE_INCLUDES_KEY } from "./yaml-includes.js";

/**
 * The use classes of the aliases of a YAML command file (config-documents.ts, ADR-048): an alias
 * under a key that the file's readers read values of (a command key, a variable map, a container
 * key, an include) gives its node's values again there, once per key; an alias anywhere else
 * gives nothing new, as its node is read where it is written. The classes are the keys of the
 * file kind, a fixed few, so each node is read a fixed number of times.
 */

const OTHER_CLASS = "";
const ROOT_CLASS_PREFIX = "root:";

/** The keys that the readers of every YAML file kind read the values of. */
const READ_KEYS: readonly string[] = [...PAIRED_KEYS, HEALTHCHECK_TEST_KEY, AZURE_TEMPLATE_KEY];

/** The top-level keys whose whole tree names included files. */
const INCLUDE_ROOTS: ReadonlySet<string> = new Set([GITLAB_INCLUDE_KEY, TASKFILE_INCLUDES_KEY]);

/**
 * The use class scope of a place: its key, the top-level key above it, and the key that decides
 * its class. That key is the nearest one, past list indexes and the keys under it, that the
 * readers read the values of. An alias of one value (`variables: { G: *g }`) or of a list item
 * has the class of the map or list that holds it. A key right under a variable map is a
 * variable's name, which never decides a class, even when it is spelled like a read key.
 */
export interface YamlUseScope {
  readonly key?: string | number | undefined;
  readonly root?: string | number | undefined;
  readonly name: string;
  readonly classKey?: string | undefined;
}

const TOP_SCOPE: YamlUseScope = { name: OTHER_CLASS };

/** The name of a class: its key, else an include root, else none. */
function classNameOf(classKey: string | undefined, root: string | number | undefined): string {
  if (classKey !== undefined) {
    return classKey;
  }
  return typeof root === "string" && INCLUDE_ROOTS.has(root)
    ? `${ROOT_CLASS_PREFIX}${root}`
    : OTHER_CLASS;
}

/** The use classes of the aliases of a file of `kind`, one scope per place of the walk. */
export function aliasUseClass(kind: YamlCommandFile): AliasUseClasses<YamlUseScope> {
  const variableMaps = kind.environment.keys;
  const matrixKeys = kind.jobMatrix?.layout.keys ?? [];
  const keys = new Set([...kind.commandKeys, ...variableMaps, ...READ_KEYS, ...matrixKeys]);
  const below = (scope: YamlUseScope, key: string | number): YamlUseScope => {
    const isVariableName = typeof scope.key === "string" && variableMaps.has(scope.key);
    const isClassKey = typeof key === "string" && keys.has(key) && !isVariableName;
    const classKey = isClassKey ? key : scope.classKey;
    const root = scope === TOP_SCOPE ? key : scope.root;
    return { key, root, classKey, name: classNameOf(classKey, root) };
  };
  return { top: TOP_SCOPE, below, nameOf: (scope) => scope.name };
}

/** The values of a YAML file of `kind` where they are used, its aliases and references followed. */
export const yamlDocumentValues = (
  documents: readonly TreeNode[],
  kind: YamlCommandFile,
): DocumentValue[] => usedDocumentValues(documents, aliasUseClass(kind), kind.references);
