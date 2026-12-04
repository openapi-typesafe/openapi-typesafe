import type { DocumentString } from "./config-documents.js";
import { escapeWidth } from "./exec-form-scripts.js";
import type { FileVariables, VariableProgramUse, VariableReference } from "./file-variables.js";
import { NOT_FOUND, nextPartSearch } from "./forward-search.js";
import { withUnreadVariables } from "./shell-variables.js";
import type { ShellWord } from "./shell-word-parts.js";
import {
  type EmbeddedScript,
  type Hole,
  type HoleKind,
  type PlacedCharacters,
  placedScript,
} from "./source/embedded-script.js";
import type { Span } from "./source/span.js";
import { EXPRESSION_OPEN, expressionEnd, expressionLiterals } from "./workflow-expressions.js";
import {
  readReferences,
  toolReferenceSpans,
  type VariableReferences,
} from "./yaml-environments.js";

/**
 * The front-end of YAML files for ADR-048 (CI workflows, Compose, Taskfiles, hook configs): a
 * value that holds shell text as an embedded script. Its text is the value that YAML decodes
 * (quotes, escapes, folded lines and indents taken off), each character placed where the file
 * writes it. What a tool fills before the shell runs is a hole: a `${{ }}` expression, a
 * parameter (`$[[ ]]`, `<< parameters.x >>`), the file tool's own reference (Task `{{.GEN}}`),
 * a Compose variable (`${VAR}`); Compose gives `$$` to the shell as one `$`.
 */

type Quoting = "double" | "single" | "plain";

const DOUBLE_QUOTE = '"';
const SINGLE_QUOTE = "'";
const BACKSLASH = "\\";
const BLANK = " ";
const DOLLAR = "$";
const BRACE_OPEN = "{";
const BRACE_CLOSE = "}";
const LINE_BREAKS: ReadonlySet<string | undefined> = new Set(["\n", "\r"]);
const BLANKS: ReadonlySet<string | undefined> = new Set([" ", "\t"]);
const NAME_START_RE = /[A-Za-z_]/;
const NAME_CHARACTER_RE = /[A-Za-z0-9_]/;
/** What a quoted scalar cannot hold as it is, so a new word with it is no edit in place. */
const UNWRITABLE: Readonly<Record<Quoting, RegExp | undefined>> = {
  double: /["\\]/,
  single: /'/,
  plain: undefined,
};

/** How a scalar is quoted, by the characters around its text as written. */
function quotingOf(text: string, scalar: DocumentString): Quoting {
  const { start, end } = scalar.content;
  const quote = start > scalar.start ? text[start - 1] : undefined;
  if (quote !== text[end]) {
    return "plain";
  }
  if (quote === DOUBLE_QUOTE) {
    return "double";
  }
  return quote === SINGLE_QUOTE ? "single" : "plain";
}

/** The offset after a line break at `at` and the blanks that indent the next line. */
function afterBreak(text: string, at: number): number {
  let next = at;
  while (LINE_BREAKS.has(text[next])) {
    next++;
  }
  while (BLANKS.has(text[next])) {
    next++;
  }
  return next;
}

/** Where a scalar's written text is read from, and how it is quoted. */
interface Cursor {
  readonly at: number;
  readonly end: number;
  readonly quoting: Quoting;
}

/** Where the file writes one character of the value, and where the next one is looked for. */
interface Placed {
  readonly offset: number;
  readonly next: number;
}

/**
 * Places one character of the decoded value: at an escape that writes it, at the same character,
 * or at the line break that folds to it, past the blanks and breaks that YAML takes off. A
 * character found nowhere (the second half of a long escape) is placed where the search started.
 */
function placeCharacter(text: string, cursor: Cursor, char: string): Placed {
  for (let at = cursor.at; at < cursor.end; at++) {
    const written = text[at];
    if (cursor.quoting === "double" && written === BACKSLASH) {
      if (!LINE_BREAKS.has(text[at + 1])) {
        return { offset: at, next: at + escapeWidth(text, at) };
      }
      // An escaped line break joins two lines and writes nothing.
      at = afterBreak(text, at + 1) - 1;
      continue;
    }
    if (cursor.quoting === "single" && written === SINGLE_QUOTE && text[at + 1] === SINGLE_QUOTE) {
      return { offset: at, next: at + 2 };
    }
    if (written === char) {
      return { offset: at, next: at + 1 };
    }
    if (char === BLANK && LINE_BREAKS.has(written)) {
      return { offset: at, next: afterBreak(text, at) };
    }
    if (!BLANKS.has(written) && !LINE_BREAKS.has(written)) {
      break;
    }
  }
  return { offset: Math.min(cursor.at, Math.max(cursor.end - 1, 0)), next: cursor.at };
}

/** The decoded value of a scalar, each character placed where the file writes it. */
export function scalarCharacters(text: string, scalar: DocumentString): PlacedCharacters {
  const quoting = quotingOf(text, scalar);
  const offsets: number[] = [];
  let cursor: Cursor = { at: scalar.content.start, end: scalar.content.end, quoting };
  for (let index = 0; index < scalar.value.length; index++) {
    const placed = placeCharacter(text, cursor, scalar.value[index] as string);
    offsets.push(placed.offset);
    cursor = { ...cursor, at: placed.next };
  }
  return { text: scalar.value, offsets };
}

/** The end of a Compose variable that starts at `at` (`$NAME`, `${…}`), or undefined. */
function composeVariableEnd(text: string, at: number, closes: (from: number) => number) {
  if (NAME_START_RE.test(text.charAt(at + 1))) {
    let end = at + 2;
    while (NAME_CHARACTER_RE.test(text.charAt(end))) {
      end++;
    }
    return end;
  }
  const close = text[at + 1] === BRACE_OPEN ? closes(at + 2) : NOT_FOUND;
  return close === NOT_FOUND ? undefined : close + 1;
}

/** Placed text as Compose gives it to a shell, and the holes of its variables. */
interface ComposeRead {
  readonly placed: PlacedCharacters;
  readonly holes: Span[];
}

/** What Compose gives the shell: `$$` as one `$`, each `$NAME` and `${…}` a hole it fills. */
function composeRead({ text, offsets }: PlacedCharacters): ComposeRead {
  const closes = nextPartSearch(text, BRACE_CLOSE);
  const read = { characters: [] as string[], offsets: [] as number[] };
  const holes: Span[] = [];
  const copy = (start: number, end: number): void => {
    read.characters.push(...text.slice(start, end));
    read.offsets.push(...offsets.slice(start, end));
  };
  for (let at = 0; at < text.length; ) {
    const end = text[at] === DOLLAR ? composeVariableEnd(text, at, closes) : undefined;
    if (text[at] === DOLLAR && text[at + 1] === DOLLAR) {
      // The `$` is placed at the first of the two, so a word with it names both.
      copy(at, at + 1);
      at += 2;
    } else if (end !== undefined) {
      holes.push({ start: read.characters.length, end: read.characters.length + end - at });
      copy(at, end);
      at = end;
    } else {
      copy(at, at + 1);
      at += 1;
    }
  }
  return { placed: { text: read.characters.join(""), offsets: read.offsets }, holes };
}

/** The decoded value of a scalar as the file's tool gives it to a shell (Compose `$$` as `$`). */
export function toolCharacters(
  text: string,
  scalar: DocumentString,
  references?: VariableReferences,
): PlacedCharacters {
  const decoded = scalarCharacters(text, scalar);
  return references?.environment.hasDollarEscapes === true ? composeRead(decoded).placed : decoded;
}

/** The `${{ }}` expressions of a text that close: every CI tool fills them. */
function expressionSpans(text: string): Span[] {
  const spans: Span[] = [];
  for (let open = text.indexOf(EXPRESSION_OPEN); open !== NOT_FOUND; ) {
    const end = expressionEnd(text, open);
    if (end === undefined) {
      break;
    }
    spans.push({ start: open, end });
    open = text.indexOf(EXPRESSION_OPEN, end);
  }
  return spans;
}

/** Holes sorted by start, without one that starts inside an earlier one. */
function apartHoles(holes: readonly Hole[]): Hole[] {
  const sorted = [...holes].sort((left, right) => left.span.start - right.span.start);
  const apart: Hole[] = [];
  for (const hole of sorted) {
    const last = apart.at(-1);
    if (last === undefined || hole.span.start >= last.span.end) {
      apart.push(hole);
    }
  }
  return apart;
}

const holesOf = (kind: HoleKind, spans: readonly Span[]): Hole[] =>
  spans.map((span) => ({ kind, span }));

/**
 * The string literals of the `${{ }}` expressions of a placed text, each a script: what the
 * expression gives can be one of them (`${{ inputs.gen || 'npx openapi-typescript' }}`), so
 * each is command text where the expression is.
 */
function expressionLiteralScripts(
  text: string,
  placed: PlacedCharacters,
  holes: readonly Hole[],
): EmbeddedScript[] {
  return holes
    .filter((hole) => hole.kind === "ci-expression")
    .flatMap(({ span }) =>
      expressionLiterals(placed.text.slice(span.start, span.end)).map((literal) => {
        const start = span.start + literal.start;
        const end = start + literal.text.length;
        const characters = { text: literal.text, offsets: placed.offsets.slice(start, end) };
        return placedScript(text, characters, "whole");
      }),
    );
}

/** The script of a value that holds shell text, read whole, and what quoting it is written in. */
export interface YamlScript {
  readonly script: EmbeddedScript;
  /** The string literals of its expressions, each command text of its own. */
  readonly literals: readonly EmbeddedScript[];
  /** Whether a word can be written into the value in place, as it is. */
  readonly isWritable: (text: string) => boolean;
}

/** The script of a YAML value that holds shell text, with the holes its tools fill. */
export function yamlScript(
  text: string,
  scalar: DocumentString,
  references?: VariableReferences,
): YamlScript {
  const decoded = scalarCharacters(text, scalar);
  const isCompose = references?.environment.hasDollarEscapes === true;
  const { placed, holes } = isCompose ? composeRead(decoded) : { placed: decoded, holes: [] };
  const all = apartHoles([
    ...holesOf("ci-expression", expressionSpans(placed.text)),
    ...holesOf("ci-parameter", references?.parameters.references(placed.text) ?? []),
    ...holesOf("tool-reference", references ? toolReferenceSpans(placed.text, references) : []),
    ...holesOf("compose-variable", holes),
  ]);
  const unwritable = UNWRITABLE[quotingOf(text, scalar)];
  return {
    script: placedScript(text, placed, "whole", all),
    literals: expressionLiteralScripts(text, placed, all),
    isWritable: (written) => unwritable === undefined || !unwritable.test(written),
  };
}

/**
 * The variables of a file as its holes reach them: a word that a hole makes (`${{ env.GEN }}`,
 * `{{.GEN}}`) is looked up as the shell variable it names, and named as the file writes it. A
 * program that a parameter fills whole (`<< parameters.gen >>`) is what the run gives, as a
 * `${{ inputs.gen }}` is (shell-variables.ts `withUnreadVariables`).
 */
export function holeVariables(
  known: FileVariables,
  references?: VariableReferences,
): FileVariables {
  const unread = withUnreadVariables(known);
  const asRead = (word: ShellWord): ShellWord => ({
    ...word,
    raw: readReferences(word.raw, references && withoutEscapes(references)),
  });
  return {
    programAt: (word): VariableProgramUse | undefined => {
      const read = asRead(word);
      // Only a word that a hole makes is a value the run gives; the script sets its own.
      const found = (read.raw === word.raw ? known : unread).programAt(read);
      return found === undefined ? undefined : { ...found, written: word.raw };
    },
    referenceAt: (word): VariableReference | undefined => {
      const found = known.referenceAt(asRead(word));
      return found === undefined ? undefined : { ...found, written: word.raw };
    },
  };
}

/** References whose `$$` the script has read already (composeRead). */
const withoutEscapes = (references: VariableReferences): VariableReferences => ({
  ...references,
  environment: { ...references.environment, hasDollarEscapes: false },
});
