import type { Span } from "../source/span.js";
import { filePathOf, isFileKey } from "./data-destinations.js";
import type { DataFlow } from "./data-flow.js";

/** A file a pipe gives a shell as its script (`cat gen.sh | bash -s -- -it`). */
export interface FedScript {
  /** The file's path as the reader writes it. */
  readonly path: string;
  /** The shell's command in the Source: its words after the options are the parameters. */
  readonly runner: Span;
}

/** The files the readers of a flow pipe into a shell. */
export const fedScripts = (flow: DataFlow): FedScript[] =>
  flow.readers.flatMap(({ key, runner }) =>
    runner !== undefined && isFileKey(key) ? [{ path: filePathOf(key), runner }] : [],
  );
