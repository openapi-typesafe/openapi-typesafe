import { lexShell } from "../shell-lexer/shell-lexer.js";
import { NestedSyntax } from "../shell-parser/nested-syntax.js";
import { parseShell } from "../shell-parser/shell-parser.js";
import type { KeyCopy } from "../source/embedded-script.js";
import type { Span } from "../source/span.js";
import type { Destination } from "./data-destinations.js";
import { emptyFound, type Found } from "./found-invocations.js";
import { readTokens } from "./invocation-finder.js";
import { setsXpgEcho } from "./producer-texts.js";
import { sourceScript } from "./script-text.js";

/**
 * What a text does to the data the reader follows, as the reader itself reads it (ADR-048, step
 * 5 review round 4): the files it writes (`tee`) or may copy one into another (a program the
 * reader does not know, `cp a b`), the files it reads (`cat`) or runs (`sh gen.sh`,
 * `node s.js`), the text it runs (`| sh`), the functions it defines and where its output goes.
 * command-effects.ts says the same of the language alone. A text that writes nothing but
 * possible copies reads the same wherever it runs; whether those copies or its reads meet the
 * text around it is for its use to check (shared-lists.ts `heldStubs`).
 */

export interface ReaderEffects {
  /**
   * Whether the reader finds the text writes data it follows, runs text, sends output anywhere
   * but the script's own output or a file, defines a function, or holds text it cannot read.
   */
  readonly isWriting: boolean;
  /** The keys of the data the text writes or may copy into: files, function outputs. */
  readonly writtenKeys: ReadonlySet<string>;
  /** The keys of the data the text reads or runs: files, the functions of its programs. */
  readonly readKeys: ReadonlySet<string>;
  /** The keys the text runs (`sh gen.sh`). */
  readonly runKeys: readonly string[];
  /** The keys whose data the text may copy into another key (`cp a b`, `foo a b`). */
  readonly copies: readonly KeyCopy[];
  /** The names of the functions the text defines. */
  readonly functions: ReadonlySet<string>;
}

const OUTPUT_KIND = "output";
const NONE_KIND = "none";
const KEY_KIND = "key";

/** Whether data goes only to the script's output, or nowhere. */
const isOwnOutput = (destination: Destination): boolean =>
  destination.kind === OUTPUT_KIND || destination.kind === NONE_KIND;

/** Whether data goes to the script's output, nowhere, or a file. */
const isOwnOrFile = (destination: Destination): boolean =>
  isOwnOutput(destination) || destination.kind === KEY_KIND;

/** Whether a reading changed anything the reader follows but files (above). */
function isWritingFound(found: Found): boolean {
  const { flow, uses } = found;
  const descriptors = flow.scriptDescriptors;
  return (
    flow.keyed.length > 0 ||
    found.written.length > 0 ||
    found.data.length > 0 ||
    found.filled.length > 0 ||
    found.unread.length > 0 ||
    uses.functionNames.length > 0 ||
    uses.targets.length > 0 ||
    !isOwnOutput(descriptors.out) ||
    !isOwnOutput(descriptors.err) ||
    flow.readers.some((reader) => !isOwnOrFile(reader.destination))
  );
}

/** What a shell text with the holes `holes` does to the data the reader follows (above). */
export function readerEffects(text: string, holes: readonly Span[]): ReaderEffects {
  const script = sourceScript(text, holes);
  const found = emptyFound(setsXpgEcho(text), script);
  const lexed = lexShell({ text, holes });
  const syntax = new NestedSyntax(text, parseShell);
  readTokens(found, { script, lexed, depth: 0, syntax }, lexed.tokens, {
    start: 0,
    end: text.length,
  });
  return {
    isWriting: isWritingFound(found),
    writtenKeys: new Set([
      ...found.flow.keyed.map((keyed) => keyed.key),
      ...found.flow.readers.flatMap(({ destination }) =>
        destination.kind === KEY_KIND ? [destination.key] : [],
      ),
    ]),
    readKeys: new Set([...found.flow.readers.map((reader) => reader.key), ...found.flow.runKeys]),
    runKeys: [...found.flow.runKeys],
    copies: found.flow.readers.flatMap(({ key, destination }) =>
      destination.kind === KEY_KIND ? [{ from: key, to: destination.key }] : [],
    ),
    functions: new Set(found.uses.functionNames.map((name) => text.slice(name.start, name.end))),
  };
}
