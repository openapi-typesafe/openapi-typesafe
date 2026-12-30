import type { ExtraSchemaStep } from "./extra-schema-step.js";
import type { GuardedRunStep } from "./guarded-run-step.js";
import type { KeptPackageStep } from "./kept-package-step.js";
import type { UncertainCause } from "./make-line-types.js";
import type { RemovedOptionStep } from "./removed-option-step.js";
import type { ProvenRename } from "./rename-proof.js";
import type { SourcePathStep } from "./source-path-steps.js";
import type { CallerFlags, VariableFlagStep } from "./variable-flag-steps.js";

/**
 * What a migration found in one file: changes it made, and steps it leaves to the user. Both are
 * closed sets of facts, not text; the report turns them into messages (application/report.ts).
 * They go to the report and the log, so a version spec in them has its URL credentials hidden
 * (domain/url-credentials.ts).
 */

/** A place in a text, 1-based. */
export interface TextPosition {
  readonly line: number;
  readonly column: number;
}

/** A piece of a word (or flag) that make builds from text written in different places. */
export interface WrittenPiece {
  readonly text: string;
  readonly location: string;
}

/** A word as written and the word it would become. */
export type WordRename = { readonly from: string; readonly to: string };

/** Why a container's program is not known: its image's program, or another Compose file. */
export type ContainerUnknown = "image-program" | "other-file";

/**
 * Why a Compose include was not read: its file is missing, outside the project, remote or named
 * by a variable, or it includes the file again (a cycle, which Compose rejects).
 */
export type IncludeProblem = "not-in-project" | "cycle";

/** A rename in a command that a variable's value holds: the value text is what was rewritten. */
type InValue = { readonly inValueOf?: string };
export type Change =
  | {
      readonly kind: "dependency-renamed";
      readonly field: string;
      readonly from: string;
      readonly to: string;
      readonly spec: string;
    }
  | {
      readonly kind: "catalog-entry-renamed";
      readonly catalog: string;
      readonly from: string;
      readonly to: string;
      readonly spec: string;
    }
  | {
      readonly kind: "import-renamed";
      readonly field: string;
      readonly from: string;
      readonly to: string;
      readonly target: string;
    }
  | {
      readonly kind: "alias-renamed";
      readonly field: string;
      readonly name: string;
      readonly spec: string;
    }
  | ({ readonly kind: "command-renamed"; readonly location: string } & InValue & ProvenRename)
  | {
      readonly kind: "package-name-renamed";
      readonly location: string;
      readonly from: string;
      readonly to: string;
    }
  | ({
      readonly kind: "flag-renamed";
      readonly location: string;
      readonly from: string;
      readonly to: string;
    } & InValue)
  | ({ readonly kind: "specifier-renamed"; readonly line: number } & WordRename)
  | { readonly kind: "transform-rewritten"; readonly line: number }
  | { readonly kind: "declaration-removed"; readonly line: number; readonly name: string };

/**
 * An old package name the tool does not migrate: in a command (`keptFlags`: the old flags kept
 * with it; `searchPath`: a PATH change before it or before `pathUse`, where a variable that
 * holds it runs, search-path.ts), in an ignored file, or left after the run (old-name-left).
 */
type OldNameStepKind = "old-name-in-command" | "ignored-file-names-package" | "old-name-left";

/**
 * Why a word after the generator may hold old flags that the tool cannot see: its value is not
 * known, make may take it from its command line or the environment (`FLAGS ?= …`), or npm
 * gives it from the `config` of package.json, which `npm config` or the environment may
 * replace (`$npm_package_config_flags`).
 */
export type UnseenValue =
  "unknown" | "make-command-line-or-environment" | "npm-config-or-environment";

export type ManualStep =
  | { readonly kind: "entry-not-edited"; readonly field: string; readonly name: string }
  | {
      readonly kind: "name-collision";
      readonly field: string;
      readonly from: string;
      readonly to: string;
    }
  | {
      readonly kind: "catalog-reference-kept" | "catalog-entry-outside";
      readonly field: string;
      readonly name: string;
      readonly catalog: string;
    }
  /** A dependency on a catalog entry that no catalog of the workspace has. */
  | {
      readonly kind: "catalog-entry-missing";
      readonly field: string;
      readonly name: string;
      readonly catalog: string;
    }
  | { readonly kind: "catalog-entry-in-use"; readonly catalog: string; readonly name: string }
  | { readonly kind: "peer-dependency-renamed"; readonly name: string }
  | { readonly kind: "spec-kept"; readonly name: string; readonly spec: string }
  /** A dependency under an original name whose spec points at a local package. */
  | {
      readonly kind: "local-package";
      readonly field: string;
      readonly name: string;
      readonly spec: string;
    }
  | { readonly kind: "override-names-package"; readonly field: string; readonly name: string }
  /** A pattern of a config (Jest's `moduleNameMapper`) that names an old package. */
  | {
      readonly kind: "pattern-names-package";
      readonly location: string;
      readonly value: string;
      readonly name: string;
      readonly to: string;
    }
  /** A package manager setting (not an override) that names an old package. */
  | { readonly kind: "setting-names-package"; readonly field: string; readonly name: string }
  | { readonly kind: "versioned-command"; readonly location: string }
  | VariableFlagStep
  /** A pinned old package, or a removal of one (`npm uninstall x`): kept, it names no successor. */
  | KeptPackageStep
  | { readonly kind: "old-package-file"; readonly location: string; readonly path: string }
  | GuardedRunStep
  | {
      readonly kind: OldNameStepKind;
      readonly location: string;
      readonly word: string;
      readonly pieces?: readonly WrittenPiece[];
      readonly keptFlags?: readonly string[];
      /** The word after the name that cannot be renamed, so the invocation kept its name. */
      readonly blockedBy?: string;
      /** Why `blockedBy` may hold old flags, when it is a value the tool cannot see. */
      readonly blockerValue?: UnseenValue;
      /** A caller that passes old flags to the command's body, which kept the name with them. */
      readonly calledWith?: CallerFlags;
      /** A program that gets the value in its environment, unread, so the value was kept. */
      readonly readBy?: string;
      /** Whether the command only looks the program up, and its result is used for more. */
      readonly isLookup?: boolean;
      readonly searchPath?: "wrapper" | "open";
      /** Where a variable whose value the step keeps runs it after that PATH change. */
      readonly pathUse?: string;
      /** The other lines of the same document whose code shows the old name (old-name-left). */
      readonly alsoLines?: readonly number[];
    }
  /** An old flag of the generator whose characters quotes split where it is written. */
  | {
      readonly kind: "split-flag";
      readonly location: string;
      readonly flag: string;
      readonly pieces?: readonly WrittenPiece[];
    }
  /**
   * A long option of the old generator left in a final text outside prose (`--immutable-types`,
   * `immutableTypes: true` in an options object the tool did not read as one).
   */
  | { readonly kind: "old-flag-left"; readonly location: string; readonly flag: string }
  | RemovedOptionStep
  | ExtraSchemaStep
  /**
   * Text that a YAML anchor gives to containers that run it differently (one runs the generator,
   * another a program of its own), with the renames the generator's reading would make.
   */
  | {
      readonly kind: "shared-container-text";
      readonly location: string;
      readonly renames: readonly WordRename[];
    }
  /**
   * A line of a file that several Makefiles include (or run) and read with different values, so
   * that one runs the generator there and another not, with the renames the generator's reading
   * would make.
   */
  | {
      readonly kind: "included-text-differs";
      readonly location: string;
      readonly readers: readonly string[];
      readonly renames: readonly WordRename[];
    }
  /**
   * An item of a container's exec-form list that holds a whole command line of the generator,
   * which no shell splits, with the renames that reading it as one would make.
   */
  | {
      readonly kind: "command-line-in-item";
      readonly location: string;
      readonly renames: readonly WordRename[];
    }
  /**
   * Words of a generator command that a Makefile runs, written in a file it includes that the
   * project does not list (git ignores it): the tool does not edit that file, so it names the
   * renames the command needs there.
   */
  | {
      readonly kind: "unlisted-file-text";
      readonly location: string;
      readonly renames: readonly WordRename[];
    }
  /**
   * Make text whose role depends on what the tool does not read (a line after a computed rule
   * head, a recipe prefix it does not know, eval text past the depth it reads), with the
   * renames that reading it as shell text would make.
   */
  | {
      readonly kind: "uncertain-make-text";
      readonly location: string;
      readonly cause: UncertainCause;
      readonly renames: readonly WordRename[];
    }
  /**
   * A container whose program the tool cannot see, with the renames that reading it as written
   * would make.
   */
  | {
      readonly kind: "container-not-known";
      readonly location: string;
      readonly unknown: ContainerUnknown;
      readonly renames: readonly WordRename[];
    }
  /** A Compose `include` path whose file the tool did not read. */
  | {
      readonly kind: "compose-include-not-read";
      readonly location: string;
      readonly path: string;
      readonly problem: IncludeProblem;
    }
  /** A Compose service that a file the Compose file includes defines too. */
  | {
      readonly kind: "compose-service-conflict";
      readonly location: string;
      readonly service: string;
    }
  /**
   * A GitLab `!reference` in a command list whose node the tool cannot read (an included file
   * may hold it), so the commands it gives are not known.
   */
  | { readonly kind: "reference-not-read"; readonly location: string; readonly reference: string }
  /** A CI step whose `shell` is a program the tool does not read (`shell: python`). */
  | { readonly kind: "script-not-shell"; readonly location: string; readonly shell: string }
  | { readonly kind: "command-string"; readonly line: number; readonly to: string }
  | { readonly kind: "config-unreadable"; readonly position: TextPosition | undefined }
  | { readonly kind: "manifest-not-read" }
  /** A patch file (patch-package, pnpm, Yarn) of an old package's code. */
  | { readonly kind: "old-package-patch"; readonly name: string; readonly to: string }
  /** A Deno config names an import map by a URL or a path outside the project. */
  | { readonly kind: "import-map-not-editable"; readonly reference: string }
  | { readonly kind: "options-not-inspected"; readonly line: number }
  /** A spread in the options (`...base`) of an object the tool cannot read. */
  | { readonly kind: "options-spread-not-inspected"; readonly line: number }
  | SourcePathStep
  /** A specifier of a config (`imports`, `browser`) that reaches into a renamed package. */
  | { readonly kind: "deep-target"; readonly location: string; readonly specifier: string }
  /** A config path into the installed files of an old package, which the new one does not have. */
  | {
      readonly kind: "old-package-path";
      readonly location: string;
      readonly path: string;
      readonly to: string;
    }
  | {
      readonly kind: "dynamic-specifier";
      readonly line: number;
      readonly value: string;
      /** The new name of the package the specifier starts with. */
      readonly to: string;
    }
  | {
      readonly kind: "string-names-package";
      readonly line: number;
      readonly value: string;
      readonly to: string;
    }
  | {
      readonly kind: "old-peer-needed";
      readonly dependent: string;
      readonly peer: string;
      readonly range: string;
    }
  | {
      readonly kind: "transform-not-rewritten";
      readonly line: number;
      readonly reason: TransformKeepReason;
    }
  | { readonly kind: "legacy-callback"; readonly line: number; readonly callback: string }
  | {
      readonly kind: "package-not-declared";
      readonly line: number;
      readonly name: string;
      /** The original packages that installed it as their own dependency. */
      readonly installers: readonly string[];
    };

/** Why a `transform` callback was left as it is. */
export type TransformKeepReason =
  | "other-callbacks"
  | "not-a-function"
  | "shared-function"
  | "shared-options"
  | "unknown-return"
  | "typed-options"
  | "spread-options"
  | "declared-type"
  | "in-spread";

/** A file's new text and what was found in it. Unchanged text means nothing to write. */
export interface FileMigration {
  readonly text: string;
  readonly changes: readonly Change[];
  readonly manualSteps: readonly ManualStep[];
}

/** The result for a file that the migration does not touch. */
export function unchanged(text: string): FileMigration {
  return { text, changes: [], manualSteps: [] };
}
