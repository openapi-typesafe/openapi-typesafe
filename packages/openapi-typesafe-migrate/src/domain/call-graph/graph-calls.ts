import type { OpenEdge } from "../closed-set.js";
import type { PositionalSlot } from "../shell-lexer/parameter-forms.js";
import type { PassedFlags } from "../shell-policy/caller-arguments.js";
import type { Span } from "../source/span.js";
import type { ArgPiece, Slot } from "./caller-slots.js";

/**
 * The nodes and edges of the call graph (docs/architecture/migrate-call-graph.md): the bodies,
 * the calls into them, and what the front-ends give the graph. Their own module, so the graph
 * (caller-graph.ts), its pass and its summaries share them without a cycle.
 */

/** A runnable body: its kind and place (`script:gen.sh`, `function:lib.sh:f:12`). */
export type BodyKey = string & { readonly __body: unique symbol };

/** A parameter of a just recipe: the positions its name reads, and what its default reads. */
export interface NamedParameter {
  readonly slot: PositionalSlot;
  readonly defaults: readonly Slot[];
}

/** What a call gives the named slots of its callee (call-filling.ts). */
export interface NamedPieces {
  /** The variables of the callee's file that the call sets (`just flags=-it gen`). */
  readonly variables?: ReadonlyMap<string, readonly ArgPiece[]> | undefined;
  /** What the call sets, where the tool does not know which variable of the callee it is. */
  readonly anyVariable?: readonly ArgPiece[] | undefined;
  /** The parameters that the positions of the call fill, by name. */
  readonly parameters?: ReadonlyMap<string, NamedParameter> | undefined;
  /** What the call's shell puts into the callee's text, by its place (second-shell-holes.ts). */
  readonly outer?: ((place: string) => readonly ArgPiece[] | undefined) | undefined;
  /** Whether the callee reads the call's words by position too (`$1`, `"$@"`). */
  readonly isPositional?: boolean | undefined;
  /**
   * The caller's own names that the callee reads too: its file's variables, for a recipe that
   * depends on another; all of them, for a body of the same text (a function of a recipe).
   */
  readonly passes?: "variables" | "all" | undefined;
}

/** The names of a body run in its caller's own text. */
export const OWN_NAMES: NamedPieces = { passes: "all" };

/** A call into a body. */
export interface GraphCall {
  /** The body the call is written in; undefined for a text that runs itself. */
  readonly from: BodyKey | undefined;
  /** The file the call is written in. */
  readonly path: string;
  /** Where the call starts in its text. */
  readonly at: number;
  /** `path:line` of the call, which its step names. */
  readonly location: string;
  /** Where its command stands in the file, as far as that is known (call-places.ts). */
  readonly span?: Span | undefined;
  readonly pieces: readonly ArgPiece[];
  /** What it gives the names its callee reads, where the callee reads any. */
  readonly names?: NamedPieces | undefined;
  /** Why the call may pass more than its pieces: a part the front-end did not read. */
  readonly edge?: OpenEdge | undefined;
  /** Old flags it gives in a part that is no piece (a `set` before a forward). */
  readonly passed?: PassedFlags | undefined;
  /**
   * Whether the call is sure to reach the body with its words alone: resolved to one body,
   * in a caller that reads its parameters only here.
   */
  readonly isSure: boolean;
  /** Whether the file only shows the call: the words it writes are no words the body gets. */
  readonly isShown?: boolean | undefined;
  /** Whether the tool may rename the call's written words with the generator's name. */
  readonly isEditable: boolean;
}

/** What the front-ends tell the graph. */
export interface GraphSource {
  readonly callsInto: (body: BodyKey) => readonly GraphCall[];
  /** Why a body may be run by callers the project does not show, given its seen calls. */
  readonly entryOf: (body: BodyKey, calls: readonly GraphCall[]) => OpenEdge | undefined;
}
