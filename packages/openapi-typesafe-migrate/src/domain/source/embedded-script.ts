import { DerivedTextBuilder, type SourceMap } from "./source-map.js";
import type { Span } from "./span.js";

/**
 * The shell text that a front-end finds inside another format (ADR-048): a just recipe, a
 * Dockerfile `RUN`, a CI `run:` block, a Compose `command:`. Its text is derived from the Source
 * (a de-indented block, a line without its recipe prefix, an exec-form list) and carries its map
 * back, so every edit and step is placed in the Source and named by `Source.slice(span)`.
 */

/** What fills a hole before the shell reads the text. */
export type HoleKind =
  | "just-interpolation"
  | "ci-expression"
  | "ci-parameter"
  | "tool-reference"
  | "compose-variable"
  | "make-reference";

/**
 * A construct of the outer format inside the shell text, which its tool fills before the shell
 * reads it: a just `{{ }}`, a CI `${{ }}`, a Compose `${VAR}`, a make `$(VAR)`. It is a part of
 * a word, never a
 * mask: the lexer reads it as an expansion whose value the tool does not know.
 */
export interface Hole {
  readonly kind: HoleKind;
  /** Where the hole is in the derived text. */
  readonly span: Span;
  /** Whether the text holds it short, as one stand-in character (`writeHole`). */
  readonly isShort?: boolean;
}

/** The shell dialect of an embedded text: the POSIX shell that the outer tool runs. */
export type EmbeddedDialect = "shell";

/**
 * `line`: each logical line runs in a shell of its own (just recipe lines). `whole`: one shell
 * reads the whole text (a shebang recipe, a `RUN`, a `run:` block, a command string).
 */
export type ScriptMode = "line" | "whole";

/** A possible copy of the data of one key into another (`cp a b`, data-destinations.ts keys). */
export interface KeyCopy {
  readonly from: string;
  readonly to: string;
}

/**
 * What text read elsewhere does to the data that a script's reader follows, at offset `at` of
 * the script: the keys it runs and the keys it may copy one into another. A make value whose
 * shared pipelines are read once on their own leaves this in each use (shared-lists.ts), so
 * the use's reader joins them as if it had read the pipelines there.
 */
export interface StubFlow {
  readonly at: number;
  readonly runs: readonly string[];
  readonly copies: readonly KeyCopy[];
}

/** A shell text inside another format, with its map to the Source, its holes and its mode. */
export interface EmbeddedScript {
  readonly text: string;
  readonly map: SourceMap;
  readonly dialect: EmbeddedDialect;
  readonly holes: readonly Hole[];
  readonly mode: ScriptMode;
  /**
   * The offsets of the text where a piece pasted from elsewhere in the Source starts or ends (a
   * make value in a recipe, pasted-values.ts): a word across one is named by its pieces.
   */
  readonly seams?: readonly number[];
  /**
   * The same script with other values pasted, one copy per further branch of a conditional
   * value (make-scripts/pasted-values.ts); each is read, and a rename kept only where all agree.
   */
  readonly variants?: readonly EmbeddedScript[];
  /**
   * The shared pipelines of the make values this script pastes the stub of (value-nodes.ts), each
   * a script read on its own, once for all its uses.
   */
  readonly shared?: readonly EmbeddedScript[];
  /** What the shared pipelines of those values do to the data the script touches (`StubFlow`). */
  readonly flows?: readonly StubFlow[];
  /**
   * The Source ranges of the make values the script reads: those it pastes, outside its own
   * text, and those of the references it keeps as holes. A rename there stays only where each
   * script that reads the text makes it (make-variant-findings.ts).
   */
  readonly valueRanges?: readonly Span[];
}

/**
 * The character that stands for a hole written short (`writeHole`). The hole is marked by its
 * place (`Hole.isShort`), not by the character, so a Source that writes this character itself
 * is read as it is written (ADR-048, eighteenth review).
 */
export const HOLE_STAND_IN = "\u{E000}";

/** A hole of the Source: its kind and where the Source writes it. */
export interface SourceHole {
  readonly kind: HoleKind;
  readonly span: Span;
}

/** The index of the first hole at or after `start`, from `low` on (a binary search). */
function firstHoleFrom(holes: readonly SourceHole[], start: number, low: number): number {
  let from = low;
  let to = holes.length;
  while (from < to) {
    const middle = (from + to) >> 1;
    if ((holes[middle] as SourceHole).span.start < start) {
      from = middle + 1;
    } else {
      to = middle;
    }
  }
  return from;
}

/**
 * Builds an embedded script from pieces of the Source: each piece is copied with the holes in
 * it, at their place in the derived text. A hole is copied whole or not at all, so a piece must
 * not cut one.
 */
export class EmbeddedScriptBuilder {
  private readonly builder: DerivedTextBuilder;
  private readonly sourceHoles: readonly SourceHole[];
  private readonly holes: Hole[] = [];
  private nextHole = 0;
  private copiedUpTo = 0;

  /** `holes` are the holes of the Source, in order; `start` places an empty text. */
  constructor(source: string, start: number, holes: readonly SourceHole[] = []) {
    this.builder = new DerivedTextBuilder(source, start);
    this.sourceHoles = holes;
  }

  /**
   * Appends the Source from `start` to `end`, with the holes inside it. Pieces may go back in the
   * Source (a make value joined from assignments in another order); the map keeps each run.
   */
  copy(start: number, end: number): void {
    const from = this.builder.length;
    const isBack = start < this.copiedUpTo;
    this.copiedUpTo = end;
    this.nextHole = firstHoleFrom(this.sourceHoles, start, isBack ? 0 : this.nextHole);
    let hole = this.sourceHoles[this.nextHole];
    while (hole !== undefined && hole.span.end <= end) {
      const at = from + hole.span.start - start;
      const span = { start: at, end: at + hole.span.end - hole.span.start };
      this.holes.push({ kind: hole.kind, span });
      this.nextHole += 1;
      hole = this.sourceHoles[this.nextHole];
    }
    this.builder.copy(start, end);
  }

  /**
   * Appends one character that the outer tool decodes or writes itself, placed at `at` of the
   * Source, which writes it in `width` characters.
   */
  write(char: string, at: number, width = 1): void {
    this.builder.write(char, at, width);
  }

  /**
   * Appends a hole of the Source as one stand-in character (HOLE_STAND_IN), placed where the
   * Source writes the hole. The reader treats a hole as an opaque part of a word, so its text
   * is not needed; a caller that reads the hole's own text elsewhere saves reading it again.
   */
  writeHole(hole: SourceHole): void {
    const at = this.builder.length;
    this.holes.push({ kind: hole.kind, span: { start: at, end: at + 1 }, isShort: true });
    this.builder.write(HOLE_STAND_IN, hole.span.start, hole.span.end - hole.span.start);
    this.copiedUpTo = hole.span.end;
  }

  /** The script built so far, in `mode`. */
  build(mode: ScriptMode): EmbeddedScript {
    const { text, map } = this.builder.build();
    return { text, map, dialect: "shell", holes: [...this.holes], mode };
  }
}

/** The script that is the Source from `span.start` to `span.end` as written, with its holes. */
export function sourceSpanScript(
  source: string,
  span: Span,
  mode: ScriptMode,
  holes: readonly SourceHole[] = [],
): EmbeddedScript {
  const builder = new EmbeddedScriptBuilder(source, span.start, holes);
  builder.copy(span.start, span.end);
  return builder.build(mode);
}

/**
 * A text a front-end read, and where the Source writes each of its characters: from its offset
 * to its end, which is past the whole escape that writes a decoded one (`\x74`).
 */
export interface PlacedCharacters {
  readonly text: string;
  readonly offsets: readonly number[];
  readonly ends: readonly number[];
}

/** The characters of `placed` from `start` to `end`, each with its place. */
export const sliceCharacters = (
  placed: PlacedCharacters,
  start: number,
  end = placed.text.length,
): PlacedCharacters => ({
  text: placed.text.slice(start, end),
  offsets: placed.offsets.slice(start, end),
  ends: placed.ends.slice(start, end),
});

/**
 * The script of a text whose characters a front-end placed one by one (the joined lines of a
 * Dockerfile instruction, a value after Docker's quote removal): a character the Source writes
 * as it is is copied, so runs of them map as one piece; any other one (the second character of
 * an escape) is written at its place. `holes` are where the derived text has its holes.
 */
export function placedScript(
  source: string,
  placed: PlacedCharacters,
  mode: ScriptMode,
  holes: readonly Hole[] = [],
): EmbeddedScript {
  const builder = new EmbeddedScriptBuilder(source, placed.offsets[0] ?? 0);
  for (let index = 0; index < placed.text.length; index++) {
    const char = placed.text[index] as string;
    const at = placed.offsets[index] as number;
    const end = placed.ends[index] as number;
    if (source[at] === char && end === at + 1) {
      builder.copy(at, end);
    } else {
      builder.write(char, at, Math.max(end - at, 1));
    }
  }
  return { ...builder.build(mode), holes };
}
