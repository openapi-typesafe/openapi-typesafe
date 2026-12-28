import type { Locate } from "../argument-findings.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ArgPiece } from "./caller-slots.js";
import type { BodyKey } from "./graph-calls.js";

/** How a text's calls are read: where they are, and whether the tool may edit their words. */
export interface TextCallReading {
  readonly path: string;
  readonly locate: Locate;
  readonly isEditable: boolean;
  /** Whether the text is a project file run as it is: no runner (`docker run`) appends words. */
  readonly isWholeFile?: boolean;
  /** The body of the text's own commands: a script file's where it is not given. */
  readonly body?: BodyKey | undefined;
  /** What the runner of the text makes of a call's pieces (manifest-calls.ts). */
  readonly runnerPieces?: ((invocation: Invocation, pieces: ArgPiece[]) => ArgPiece[]) | undefined;
  /** Whether the runner of the text appends its words to a command (manifest-calls.ts). */
  readonly takesRunnerWords?: ((invocation: Invocation) => boolean) | undefined;
}
