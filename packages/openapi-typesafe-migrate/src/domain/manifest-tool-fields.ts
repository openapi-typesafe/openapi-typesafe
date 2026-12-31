import { isMap, type TreeMap, type TreeNode } from "./config-documents.js";
import { JEST_FIELD } from "./jest-config.js";
import {
  CATALOG_FIELD,
  DEPENDENCY_FIELDS,
  NAME_KEYED_FIELDS,
  NAME_LIST_FIELDS,
  NAMED_CATALOGS_FIELD,
  OVERRIDE_FIELDS,
  PNPM_SETTINGS_FIELD,
  WORKSPACES_FIELD,
} from "./package-names.js";

/**
 * The fields of a manifest that hold the config of a tool (`knip`, `eslintConfig`, `renovate`):
 * each one that npm, pnpm, Yarn, bun, Node and TypeScript do not define, by their docs.
 */

/** The fields whose package names the migration reads itself (manifest-migration.ts). */
const MIGRATED_FIELDS: readonly string[] = [
  ...DEPENDENCY_FIELDS,
  ...NAME_KEYED_FIELDS,
  ...NAME_LIST_FIELDS,
  ...OVERRIDE_FIELDS,
  ...[CATALOG_FIELD, NAMED_CATALOGS_FIELD, WORKSPACES_FIELD, PNPM_SETTINGS_FIELD, JEST_FIELD],
  ...["trustedDependencies", "imports", "browser", "typesVersions", "scripts"],
];
/** The other fields of a package manager, Node or TypeScript. */
const PACKAGE_FIELDS: readonly string[] = [
  ...["name", "version", "description", "keywords", "homepage", "bugs", "license", "author"],
  ...["contributors", "maintainers", "funding", "files", "exports", "main", "module", "bin"],
  ...["man", "directories", "repository", "config", "engines", "os", "cpu", "libc", "devEngines"],
  ...["private", "publishConfig", "packageManager", "type", "types", "typings", "sideEffects"],
];
const NO_TOOL_FIELDS: ReadonlySet<string> = new Set([...MIGRATED_FIELDS, ...PACKAGE_FIELDS]);

/** The values of the fields of a manifest that configure tools: maps and lists. */
export const toolFieldValues = (manifest: TreeMap): TreeNode[] =>
  manifest.entries.flatMap(({ key, value }) =>
    key.kind === "scalar" &&
    !NO_TOOL_FIELDS.has(key.value) &&
    (isMap(value) || value.kind === "list")
      ? [value]
      : [],
  );
