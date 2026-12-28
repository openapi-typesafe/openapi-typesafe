import type { CatalogPlan } from "../domain/catalog-plan.js";
import { planCatalogs } from "../domain/catalogs.js";
import { isMap, type TreeMap, valuesAt } from "../domain/config-documents.js";
import {
  declaredNames,
  localPackageNames,
  type ManifestDeclarations,
  namesUninstalledPackage,
} from "../domain/declared-packages.js";
import type { HeldValue } from "../domain/exported-values.js";
import { importMapNames } from "../domain/import-map-migration.js";
import { appendAll } from "../domain/list-append.js";
import { type MakefileMigrator, makefileMigrator } from "../domain/makefile-migration.js";
import type { ManualStep } from "../domain/migration-findings.js";
import {
  mayNameGenerator,
  namesOriginalPackage,
  WORKSPACES_FIELD,
} from "../domain/package-names.js";
import { manifestScripts, mergedScripts } from "../domain/package-scripts.js";
import { type SuccessorAliases, successorAliasedPackages } from "../domain/successor-aliases.js";
import type { CallerFlags } from "../domain/variable-flag-steps.js";
import { type ApiDescriptionParts, apiDescriptionParts } from "./api-description-parts.js";
import { type ProjectMakefiles, planCalledMakefiles } from "./called-makefiles.js";
import { planStepFiles } from "./ci-step-file-reads.js";
import { planValueReaders } from "./exported-value-readers.js";
import { imageRunSteps } from "./image-run-callers.js";
import { justRunSteps } from "./just-run-callers.js";
import { filesLinkedToOldNames, makefileLinks } from "./linked-files.js";
import { projectReadContext } from "./makefile-read-context.js";
import { type NamedImportMaps, namedImportMaps, withNamedImportMaps } from "./named-import-maps.js";
import { type PlanSource, planSourceOf } from "./plan-sources.js";
import type { DocumentReaders, ProjectFiles } from "./ports.js";
import { lazyCommandIndex } from "./project-command-index.js";
import { MANIFEST_FILE, WORKSPACE_FILE, YARNRC_FILE_NAME } from "./project-file-names.js";
import { planShellRunFiles, type ShellRunFiles } from "./shell-run-files.js";
import { type ProjectSourcedScripts, planSourcedScripts } from "./sourced-scripts.js";
import { readingFile } from "./tool-bugs.js";
import { type CiCallers, ciCallersOf } from "./yaml-callers-reach.js";
import { planYamlReach, type YamlReach } from "./yaml-file-reach.js";

/**
 * The project plan: what the manifests, catalog files and import maps of a project say, read once
 * before any file is migrated, so that each file is migrated in step with the others.
 */

/** What the plan reads files with. */
export interface PlanDependencies {
  readonly files: ProjectFiles;
  readonly readers: DocumentReaders;
}

/**
 * What every file of a project is migrated with: the tool's version, the catalog plan and what the
 * manifests declare.
 */
export interface ProjectTarget {
  readonly version: string;
  readonly catalogs: CatalogPlan;
  readonly manifests: readonly ManifestDeclarations[];
  /** The manifests and workspace files whose overrides alias original packages. */
  readonly aliases: readonly SuccessorAliases[];
  /** The files that Deno configs name as their import maps. */
  readonly importMaps: NamedImportMaps;
  /** The files that the API descriptions reach by `$ref`, which are data. */
  readonly apiDescriptionParts: ApiDescriptionParts;
  /** What the YAML files give the others: the kinds of included files, generator variables. */
  readonly yamlReach: YamlReach;
  /** The Makefiles that recipes can run, with what they set by `override`, and their includes. */
  readonly calledMakefiles: ProjectMakefiles;
  /** The migration of those Makefiles, which reads each one that includes others once. */
  readonly makefiles: MakefileMigrator;
  /** The files linked to a file that names an old package (linked-files.ts). */
  readonly linkedFiles: ReadonlySet<string>;
  /** The files that the shell scripts source, read where they source them. */
  readonly sourcedScripts: ProjectSourcedScripts;
  /** The steps at the places that run a generator image or set a just value, by file. */
  readonly runCallerSteps: ReadonlyMap<string, readonly ManualStep[]>;
  /** The Dockerfiles and justfiles that keep their old names for a caller's old flags. */
  readonly keptBodies: ReadonlyMap<string, CallerFlags>;
  /** The exported values that a reader in another file holds (exported-value-readers.ts). */
  readonly heldValues: ReadonlyMap<string, readonly HeldValue[]>;
  /** The files that a shell runs whatever their name (shell-run-files.ts). */
  readonly shellRunFiles: ShellRunFiles;
}

/**
 * A manifest, catalog or import map file as the plan reads it: whether it names an original
 * package, and its parsed roots; `roots` is undefined when the file cannot be read or parsed.
 */
interface PlanRead {
  readonly namesOriginal: boolean;
  readonly roots: readonly TreeMap[] | undefined;
}

async function readForPlan(
  path: string,
  source: PlanSource,
  dependencies: PlanDependencies,
): Promise<PlanRead> {
  const read = await dependencies.files.read(path);
  if (read.kind !== "read") {
    return { namesOriginal: false, roots: undefined };
  }
  const namesOriginal = namesOriginalPackage(read.text);
  // A file that names none of the packages adds nothing, so it is not parsed (the same gate as
  // the migration's own, which keeps large YAML files fast). The root manifest is parsed: its
  // `workspaces` field tells whether the root is a workspace root.
  const isNeeded = namesOriginal || namesUninstalledPackage(read.text) || path === MANIFEST_FILE;
  if (!isNeeded) {
    return { namesOriginal, roots: [] };
  }
  const parsed = readingFile(path, () => source.read?.(read.text, dependencies.readers));
  const roots = parsed?.kind === "read" ? parsed.documents.filter(isMap) : undefined;
  return { namesOriginal, roots };
}

/** The files at a workspace root where pnpm and yarn keep the workspace's catalogs. */
const ROOT_WORKSPACE_FILES: ReadonlySet<string> = new Set([WORKSPACE_FILE, YARNRC_FILE_NAME]);

/**
 * Whether a file of the root makes it a workspace root: a pnpm or yarn workspace file, or a
 * root manifest with `workspaces` (bun keeps its catalogs there).
 */
function marksWorkspaceRoot(path: string, roots: readonly TreeMap[] | undefined): boolean {
  if (ROOT_WORKSPACE_FILES.has(path)) {
    return true;
  }
  const manifests = path === MANIFEST_FILE ? (roots ?? []) : [];
  return manifests.some((manifest) => valuesAt(manifest, WORKSPACES_FIELD).length > 0);
}

/** The names that a manifest or an import map declares, by the role of its file. */
const DECLARED_NAMES: Readonly<
  Record<PlanSource["role"], ((root: TreeMap) => string[]) | undefined>
> = { manifest: declaredNames, "import-map": importMapNames, catalogs: undefined };

/** What a manifest or an import map declares; nothing for a file of another role. */
function declarationsOf(
  path: string,
  role: PlanSource["role"],
  roots: readonly TreeMap[] | undefined,
): ManifestDeclarations[] {
  const names = DECLARED_NAMES[role];
  if (names === undefined) {
    return [];
  }
  const isManifest = role === "manifest";
  const local = isManifest ? (roots ?? []).flatMap(localPackageNames) : [];
  const scripts = isManifest ? { scripts: mergedScripts((roots ?? []).map(manifestScripts)) } : {};
  const declared = roots && new Set(roots.flatMap(names));
  return [{ path, names: declared, localPackages: new Set(local), ...scripts }];
}

/** The successor aliases in the overrides of a manifest or a workspace file. */
function aliasesOf(path: string, roots: readonly TreeMap[] | undefined): SuccessorAliases[] {
  const names = (roots ?? []).flatMap(successorAliasedPackages);
  return names.length === 0 ? [] : [{ path, names: new Set(names) }];
}

/**
 * The files that make, Compose or a sourcing shell reads with a file that names an old package,
 * or that a Makefile reads with files the tool does not read (linked-files.ts).
 */
async function linkedFilesOf(
  referenced: { calledMakefiles: ProjectMakefiles; sourcedScripts: ProjectSourcedScripts },
  yaml: YamlReach,
  files: ProjectFiles,
) {
  const { calledMakefiles: called, sourcedScripts: sourced } = referenced;
  const links = [...makefileLinks(called), ...yaml.compose.links];
  // A Compose file whose build names the generator counts as naming it for the files linked to
  // it: a service of another file that extends one of its services runs that image (round 21).
  const building = namingBuildSources(yaml);
  // A Makefile a caller gives the generator by a value (round 25) is read like one that names it.
  const fed = called.fedGenerator ?? [];
  const seeds = new Set([...called.unreadIncludes, ...building, ...fed]);
  const linked = await filesLinkedToOldNames(links, files, seeds);
  return new Set([...linked, ...(sourced.namingSourcers ?? []), ...building]);
}

/**
 * The Compose files whose images' Dockerfiles or env files name the generator: their values
 * (`build.args`) reach the migrated text, so they are read for old flags (ADR-048, twenty-first
 * review) whatever they name themselves.
 */
const namingBuildSources = (yaml: YamlReach): string[] =>
  [...yaml.envFiles].flatMap(([path, reads]) =>
    [...reads.values()].some((read) => read.kind === "read" && mayNameGenerator(read.text))
      ? [path]
      : [],
  );

/**
 * The catalog plan of the project and what its manifests and import maps declare, from the files
 * of the listing. A file that cannot be read or parsed adds no catalogs, and is reported when it
 * is migrated; such a manifest or import map counts as declaring every package.
 */
export async function planProjectTarget(
  paths: readonly string[],
  dependencies: PlanDependencies,
  version: string,
): Promise<ProjectTarget> {
  const documents: Record<"manifest" | "catalogs", TreeMap[]> = { manifest: [], catalogs: [] };
  const manifests: ManifestDeclarations[] = [];
  const aliases: SuccessorAliases[] = [];
  let isWorkspaceRoot = false;
  const importMaps = await namedImportMaps(paths, dependencies.files, dependencies.readers);
  for (const path of paths) {
    const source = planSourceOf(path, importMaps);
    if (source === undefined) {
      continue;
    }
    const { namesOriginal, roots } = await readForPlan(path, source, dependencies);
    isWorkspaceRoot ||= marksWorkspaceRoot(path, roots);
    if (namesOriginal && source.role !== "import-map") {
      appendAll(documents[source.role], roots ?? []);
    }
    appendAll(manifests, declarationsOf(path, source.role, roots));
    appendAll(aliases, aliasesOf(path, roots));
  }
  const catalogs = planCatalogs({
    manifests: documents.manifest,
    catalogFiles: documents.catalogs,
    isWorkspaceRoot,
  });
  const declarations = withNamedImportMaps(manifests, importMaps);
  const parts = await apiDescriptionParts(paths, dependencies);
  const yamlReach = await planYamlReach(paths, dependencies);
  const ciCallers = ciCallersOf(yamlReach, dependencies.readers);
  const referenced = await planReferencedFiles(paths, dependencies, { ciCallers, yamlReach });
  const { calledMakefiles, sourcedScripts } = referenced;
  const linkedFiles = await linkedFilesOf(referenced, yamlReach, dependencies.files);
  return {
    ...{ version, catalogs, manifests: declarations, aliases, importMaps, ...referenced },
    ...{ apiDescriptionParts: parts, yamlReach, linkedFiles },
    makefiles: makefileMigrator({ ...calledMakefiles, programs: sourcedScripts.userPrograms }),
  };
}

/** The steps of two maps by file, joined. */
function joinedSteps(
  first: ReadonlyMap<string, readonly ManualStep[]>,
  second: ReadonlyMap<string, readonly ManualStep[]>,
): ReadonlyMap<string, readonly ManualStep[]> {
  const joined = new Map(first);
  for (const [path, steps] of second) {
    joined.set(path, [...(joined.get(path) ?? []), ...steps]);
  }
  return joined;
}

/** No shell script read. */
const noScript = (): undefined => undefined;

/**
 * The files that Makefiles include, scripts source and CI steps run, through one read context:
 * a file that two of them name is read once.
 */
async function planReferencedFiles(
  paths: readonly string[],
  { files, readers }: PlanDependencies,
  { ciCallers, yamlReach }: { ciCallers: CiCallers; yamlReach: YamlReach },
) {
  const reads = projectReadContext(paths, files);
  const commandIndex = lazyCommandIndex({ context: reads, readers, ciCallers });
  const calledMakefiles = await planCalledMakefiles(paths, files, reads, commandIndex);
  const shellRunFiles = await planShellRunFiles(new Set(paths), commandIndex);
  const runFiles = shellRunFiles.wholeRuns;
  const sourced = await planSourcedScripts(paths, reads, ciCallers, { commandIndex, runFiles });
  const readScript = sourced.readScript ?? noScript;
  const stepFiles = await planStepFiles(reads, readers, readScript, sourced.programs);
  const images = await imageRunSteps({ paths, files, readers, yamlReach, commandIndex });
  const justCalls = await justRunSteps({ paths, files, commandIndex });
  const values = await planValueReaders(paths, files);
  return {
    calledMakefiles,
    sourcedScripts: { ...sourced, stepFiles },
    runCallerSteps: joinedSteps(joinedSteps(images.steps, justCalls.steps), values.steps),
    keptBodies: new Map([...images.kept, ...justCalls.kept]),
    heldValues: values.held,
    shellRunFiles,
  };
}
