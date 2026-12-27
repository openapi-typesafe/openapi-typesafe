import type { OpenEdge } from "./closed-set.js";

/** A caller that passes old flags to a body: where it is, and the flags it passes. */
export interface CallerFlags {
  readonly location: string;
  readonly flags: readonly string[];
}

/**
 * The steps about old flags of the generator that the tool cannot rename where they are
 * written: in a variable, after one, or in words a caller passes on to the generator.
 */
export type VariableFlagStep =
  | {
      readonly kind: "flags-in-variable";
      readonly location: string;
      readonly variable: string;
      /** The old flags in the variable's value. */
      readonly flags: readonly string[];
    }
  | {
      readonly kind: "variable-not-only-generator";
      readonly location: string;
      readonly variable: string;
      /** The old flags of the generator after the variable, or in a variable's value there. */
      readonly flags: readonly string[];
      /** Where the variable's value was kept because of these flags (value-readers.ts). */
      readonly keptAt?: string;
    }
  /**
   * A program that gets a value naming the generator in its environment and that the tool does
   * not read (`export G=openapi-typescript; node gen.js`): the value was kept at `keptAt`.
   */
  | {
      readonly kind: "value-reader";
      readonly location: string;
      readonly variable: string;
      readonly keptAt: string;
    }
  /** Words a caller passes on to the generator (`"$@"`, `$(1)`, an alias, a script): old flags. */
  | {
      readonly kind: "caller-arguments";
      readonly location: string;
      readonly flags: readonly string[];
      /** Why more words than the flags seen may come, where the callers are open. */
      readonly edge?: OpenEdge | undefined;
      /**
       * Whether the step is at a run of an image (`docker run gen a.yaml -it`), whose words its
       * entrypoint gives the generator: the place that writes them, not the one they reach.
       */
      readonly isImageRun?: boolean;
      /**
       * Whether the step is at a just call that sets a justfile variable on its command line
       * (`just f=-it gen`), whose value a recipe pastes after the generator (round 24).
       */
      readonly isCommandLineValue?: boolean;
      /**
       * Where the generator's name was kept because this caller passes old flags (ADR-048,
       * "Groups of linked renames"): the name and the flags are renamed together, by hand.
       */
      readonly keptAt?: string;
    }
  /**
   * A place outside a Makefile that gives its variables values (`make gen V0=x`, `MAKEFLAGS`,
   * the environment with `-e`), for which the Makefile kept the generator's flags.
   */
  | {
      readonly kind: "outside-make-value";
      readonly location: string;
      readonly makefile: string;
      /** The names it sets; none where it may set any. */
      readonly names: readonly string[];
    }
  /**
   * A Dockerfile instruction the tool migrated that reads build arguments (`ARG`): it migrated
   * their defaults with the text, and a build that sets them (`--build-arg`, Compose
   * `build.args`) runs other values with the migrated text.
   */
  | {
      readonly kind: "build-argument";
      /** The old flags the migration renamed there, which a value a build sets may still hold. */
      readonly flags: readonly string[];
      readonly location: string;
      readonly names: readonly string[];
    };
