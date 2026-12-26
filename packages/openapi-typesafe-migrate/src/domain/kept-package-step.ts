/**
 * A package command the tool keeps: a pinned old package, or a removal of one (pnpm and yarn
 * fail on removing a package that is not there).
 */
export interface KeptPackageStep {
  readonly kind: "pinned-package" | "removed-package-kept";
  readonly location: string;
  readonly name: string;
  /** The old program that a launch of the pinned package runs (`npx -p x@7 x spec`). */
  readonly program?: string;
}
