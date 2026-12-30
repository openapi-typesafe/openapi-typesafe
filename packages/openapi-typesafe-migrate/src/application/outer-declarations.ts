import { type ManifestDeclarations, packageOfSpecifier } from "../domain/declared-packages.js";
import type { Change } from "../domain/migration-findings.js";
import type { OuterDeclarationStep } from "../domain/outer-declaration-step.js";
import { GENERATOR_COMMAND, PACKAGE_RENAMES } from "../domain/package-names.js";
import { NO_NAMED_IMPORT_MAPS } from "./named-import-maps.js";
import { planSourceOf } from "./plan-sources.js";
import type { DocumentReaders, OuterFile, ProjectFiles } from "./ports.js";
import type { UnaccountedFile } from "./project-accounting.js";
import { DENO_CONFIG_FILES, MANIFEST_FILE, YAML_MANIFEST_FILES } from "./project-file-names.js";
import { declarationsOf, documentRoots } from "./project-target.js";

/**
 * The old packages that the project uses and only a manifest above it declares (`--root` of one
 * package of a workspace). The files of the project get the new names, but the tool changes no
 * file above the project folder, so nothing installs the new packages: the manifest of the
 * project gets a step for each such manifest above it.
 */

const OUTER_FILE_NAMES: readonly string[] = [
  MANIFEST_FILE,
  ...YAML_MANIFEST_FILES,
  ...DENO_CONFIG_FILES,
];

/** The original package that a renamed command or specifier used before. */
function usedPackage(change: Change): string | undefined {
  switch (change.kind) {
    case "command-renamed":
      return GENERATOR_COMMAND;
    case "specifier-renamed":
      return packageOfSpecifier(change.from);
    default:
      return undefined;
  }
}

/** The original packages that the changed files use and no manifest of the project declares. */
function undeclaredUses(
  files: readonly UnaccountedFile[],
  manifests: readonly ManifestDeclarations[],
): Set<string> {
  const used = files.flatMap(({ report }) => report.changes.map(usedPackage));
  const isDeclared = (name: string): boolean =>
    manifests.some(({ names }) => names === undefined || names.has(name));
  return new Set(
    used.filter((name) => name !== undefined && PACKAGE_RENAMES.has(name) && !isDeclared(name)),
  ) as Set<string>;
}

/** What a file above the project declares. */
function outerDeclarations({ path, text }: OuterFile, readers: DocumentReaders) {
  const source = planSourceOf(path, NO_NAMED_IMPORT_MAPS);
  return source === undefined
    ? []
    : declarationsOf(path, source.role, documentRoots(text, source, readers));
}

/** The steps for the manifests above the project that declare the packages it uses (above). */
async function outerDeclarationSteps(
  used: ReadonlySet<string>,
  files: ProjectFiles,
  readers: DocumentReaders,
): Promise<OuterDeclarationStep[]> {
  if (used.size === 0) {
    return [];
  }
  const outer = await files.readAbove(OUTER_FILE_NAMES);
  return outer
    .flatMap((file) => outerDeclarations(file, readers))
    .map(({ path, names }) => ({
      kind: "outer-manifest-declares" as const,
      manifest: path,
      names: [...used].filter((name) => names?.has(name) === true).sort(),
    }))
    .filter(({ names }) => names.length > 0);
}

/** The planned files, with the steps at the manifest of the project, or else at its first file. */
export async function withOuterDeclarations(
  planned: readonly UnaccountedFile[],
  manifests: readonly ManifestDeclarations[],
  { files, readers }: { readonly files: ProjectFiles; readonly readers: DocumentReaders },
): Promise<readonly UnaccountedFile[]> {
  const steps = await outerDeclarationSteps(undeclaredUses(planned, manifests), files, readers);
  if (steps.length === 0) {
    return planned;
  }
  const own = planned.findIndex(({ report }) => report.path === MANIFEST_FILE);
  const at = own === -1 ? planned.findIndex(({ report }) => report.isChanged) : own;
  return planned.map((file, index) =>
    index === at
      ? {
          ...file,
          report: { ...file.report, manualSteps: [...file.report.manualSteps, ...steps] },
        }
      : file,
  );
}
