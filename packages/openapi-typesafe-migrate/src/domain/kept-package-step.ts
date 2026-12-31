/**
 * A package command the tool keeps: a pinned old package, or a removal of one (pnpm and yarn
 * fail on removing a package that is not there).
 */
export interface KeptPackageStep {
  readonly kind: "pinned-package" | "removed-package-kept";
  readonly location: string;
  readonly name: string;
  /** The version to pin the new package to (application/pinned-versions.ts). */
  readonly newVersion?: string;
  /** The old program that a launch of the pinned package runs (`npx -p x@7 x spec`). */
  readonly program?: string;
  /**
   * Where the launch's last word is, when it is on a later line than `location` (`npx -p x@7 \`
   * and `x spec` below it): the step is about the whole command, so it covers every line of it.
   */
  readonly through?: string;
}
