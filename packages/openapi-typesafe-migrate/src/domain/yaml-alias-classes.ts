import { HEALTHCHECK_TEST_KEY } from "./compose-healthchecks.js";
import { type AliasUseClass, ownerKey } from "./config-documents.js";
import { PAIRED_KEYS } from "./paired-key-values.js";
import { MATRIX_KEY, STRATEGY_KEY } from "./workflow-matrix.js";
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
const READ_KEYS: readonly string[] = [
  ...PAIRED_KEYS,
  HEALTHCHECK_TEST_KEY,
  STRATEGY_KEY,
  MATRIX_KEY,
  AZURE_TEMPLATE_KEY,
];

/** The top-level keys whose whole tree names included files. */
const INCLUDE_ROOTS: ReadonlySet<string> = new Set([GITLAB_INCLUDE_KEY, TASKFILE_INCLUDES_KEY]);

/** The use class of an alias at a path of a file of `kind`. */
export function aliasUseClass(kind: YamlCommandFile): AliasUseClass {
  const keys = new Set([...kind.commandKeys, ...kind.environment.keys, ...READ_KEYS]);
  return (path) => {
    const key = ownerKey(path);
    if (key !== undefined && keys.has(key)) {
      return key;
    }
    const root = path[0];
    return typeof root === "string" && INCLUDE_ROOTS.has(root)
      ? `${ROOT_CLASS_PREFIX}${root}`
      : OTHER_CLASS;
  };
}
