/**
 * The step for old packages that the migrated files use and only a manifest above the project
 * folder declares (application/outer-declarations.ts).
 */
export type OuterDeclarationStep = {
  readonly kind: "outer-manifest-declares";
  /** The path of the manifest from the project folder: `../../package.json`. */
  readonly manifest: string;
  /** The old packages, by their original names. */
  readonly names: readonly string[];
};
