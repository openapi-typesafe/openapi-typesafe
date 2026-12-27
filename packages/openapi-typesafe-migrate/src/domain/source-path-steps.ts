/** The steps of a module specifier that is a path into a package's files. */
export type SourcePathStep =
  | { readonly kind: "deep-import"; readonly line: number; readonly specifier: string }
  /** A path to the generator's program kept: the words passed after it hold old flags. */
  | {
      readonly kind: "cli-path-kept";
      readonly line: number;
      readonly specifier: string;
      readonly flags: readonly string[];
    }
  /** A path to the generator's program renamed, run with words the code computes. */
  | { readonly kind: "cli-path-open-words"; readonly line: number; readonly specifier: string }
  /** A module specifier that is a path into the installed files of an old package. */
  | {
      readonly kind: "old-package-import";
      readonly line: number;
      readonly specifier: string;
      readonly name: string;
      readonly to: string;
    };
