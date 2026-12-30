import { pushTo } from "../list-append.js";
import { type PlacedCommandText, textPlaces } from "../project-commands.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import { commandSpan } from "./call-places.js";
import type { GraphCall } from "./graph-calls.js";
import { namedSegment } from "./shell-bodies.js";
import { type LineTarget, wordRun } from "./text-line-calls.js";

/**
 * The calls of scripts and functions in the shell texts that a file of another language runs
 * (docs/architecture/migrate-call-graph.md, "One reading of a host file"), each read whole: a
 * command may go on over several lines of the file. The texts are read once, for every target.
 */
export class HostTextCalls {
  /** The runs that each word names: a script by its last segment, a function by its name. */
  private readonly bySegment = new Map<string, (() => GraphCall)[]>();
  private readonly byName = new Map<string, (() => GraphCall)[]>();

  constructor(path: string, text: string, texts: readonly PlacedCommandText[]) {
    const placesOf = textPlaces(text);
    for (const placed of texts) {
      const { lineAt, offsetAt } = placesOf(placed);
      for (const invocation of findInvocations(placed.text, placed.holes).invocations) {
        const span = commandSpan(invocation.words, offsetAt);
        for (const [index, word] of invocation.words.entries()) {
          const run = () => {
            const call = wordRun(invocation, index, `${path}:${lineAt(word.start)}`);
            return { ...call, path, at: placed.offset + word.start, span };
          };
          pushTo(this.byName, word.value, run);
          pushTo(this.bySegment, namedSegment(word.value) ?? "", run);
        }
      }
    }
  }

  /** The runs of a target. */
  callsOf(target: LineTarget): GraphCall[] {
    const runs =
      target.kind === "segment" ? this.bySegment.get(target.segment) : this.byName.get(target.name);
    return (runs ?? []).map((run) => run());
  }
}
