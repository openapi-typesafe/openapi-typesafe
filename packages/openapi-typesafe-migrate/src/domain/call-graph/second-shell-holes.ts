import type { Invocation } from "../shell-invocations/found-invocations.js";
import { parameterFormOf } from "../shell-lexer/parameter-forms.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import { sourceOffset } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import { type HeldScript, heldScripts, innermostHeld } from "./shell-bodies.js";
import { type HoleRead, POSITIONAL_FORMS, readForm } from "./word-reading.js";

/**
 * The expansions that a shell puts into the text of a second one (docs/architecture/
 * migrate-call-graph.md, "One reading of words"). `eval "gen $1"` reads the parameters of the
 * body it is in. `bash -c "gen $1" _ x` has parameters of its own, but its `$1` in double quotes
 * is the outer shell's: the script reads it by a name, which its call fills (`GraphCall.names`).
 */

/** The part of a script word that the outer shell expands, with the command it is a word of. */
export interface ExpandedPart {
  readonly command: Invocation;
  readonly part: WordPart;
}

/** The expansions among parts, also in double quotes, by where the Source writes them. */
function expansionsAt(command: Invocation, parts: readonly WordPart[]): [number, ExpandedPart][] {
  return parts.flatMap((part): [number, ExpandedPart][] => {
    if (part.kind === "double-quoted") {
      return expansionsAt(command, part.parts);
    }
    const isExpanded = part.kind === "param" || part.kind === "hole";
    return isExpanded
      ? [[sourceOffset(command.script.map, part.span.start), { command, part }]]
      : [];
  });
}

/** The holes that shells fill in the second shells' texts of a text's commands (above). */
export class SecondShellHoles {
  private readonly held: readonly HeldScript[];
  private readonly expansions = new Map<HeldScript, ReadonlyMap<number, ExpandedPart>>();

  constructor(invocations: readonly Invocation[]) {
    this.held = heldScripts(invocations);
  }

  /** The expansions of an `sh -c` script word that the shell outside it fills, by their place. */
  expansionsOf(held: HeldScript): ReadonlyMap<number, ExpandedPart> {
    const known =
      this.expansions.get(held) ??
      new Map(expansionsAt(held.command, held.command.lexed[held.index]?.parts ?? []));
    this.expansions.set(held, known);
    return known;
  }

  /**
   * How a command reads its own holes, if a shell may fill one: a hole that reads a parameter is
   * one of the command's body, or, in an `sh -c` script, of the shell outside it.
   */
  readerOf(command: Invocation): ((hole: Span) => HoleRead | undefined) | undefined {
    const { script } = command;
    if (script.holes.length === 0) {
      return undefined;
    }
    const held = innermostHeld(this.held, command);
    return (hole) => {
      const at = sourceOffset(script.map, hole.start);
      const form = parameterFormOf(script.text.slice(hole.start, hole.end));
      if (script.toolHoles.has(at) || !POSITIONAL_FORMS.has(form.kind)) {
        return undefined;
      }
      const isOuter = held !== undefined && this.expansionsOf(held).has(at);
      return isOuter ? { slot: { kind: "outer", name: `${at}` }, isExact: true } : readForm(form);
    };
  }
}
