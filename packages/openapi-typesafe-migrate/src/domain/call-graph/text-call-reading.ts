import type { Locate } from "../argument-findings.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { SourcedFunctionNames } from "../shell-policy/builtin-replacements.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { ArgPiece, ForwardPiece, OwnWord } from "./caller-slots.js";
import type { BodyKey } from "./graph-calls.js";
import type { OuterNames } from "./word-reading.js";

/** How a text's calls are read: where they are, and whether the tool may edit their words. */
export interface TextCallReading {
  readonly path: string;
  readonly locate: Locate;
  /** Where a character of the text stands in its file, where that is known. */
  readonly offsetOf?: ((index: number) => number) | undefined;
  readonly isEditable: boolean;
  /** Whether the text is a project file run as it is: no runner (`docker run`) appends words. */
  readonly isWholeFile?: boolean;
  /** What the files that the text sources define; none is read without (sourced-names.ts). */
  readonly sourced?: SourcedFunctionNames | undefined;
  /** The body of the text's own commands: a script file's where it is not given. */
  readonly body?: BodyKey | undefined;
  /** The names that the tool around the shell fills in the text (just-calls.ts). */
  readonly outer?: OuterNames | undefined;
  /** The words that an expansion of such a name gives where no caller sets it. */
  readonly ownWords?: ((forward: ForwardPiece, word: ShellWord) => readonly OwnWord[]) | undefined;
  /** What the runner of the text makes of a call's pieces (manifest-calls.ts). */
  readonly runnerPieces?: ((invocation: Invocation, pieces: ArgPiece[]) => ArgPiece[]) | undefined;
  /** Whether the runner of the text appends its words to a command (manifest-calls.ts). */
  readonly takesRunnerWords?: ((invocation: Invocation) => boolean) | undefined;
}
