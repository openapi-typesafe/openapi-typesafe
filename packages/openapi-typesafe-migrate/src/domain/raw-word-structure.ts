import type { StructureIndex } from "./shell-lexer/structure-index.js";
import { scanStructure } from "./shell-lexer/structure-scan.js";
import { expressionSpans } from "./workflow-expressions.js";

/**
 * The structure index of a raw text (a word as written), as the shared lexer scans it: where each
 * quote, substitution and expansion of it opens and ends, nested ones too, found by one scan. The
 * raw text of a word has lost the holes of its script; a CI expression (`${{ inputs.gen }}`) is
 * the one the lexer would read wrongly (its `}` would close a `${`), so it is a hole again here.
 */
export const rawStructure = (raw: string): StructureIndex =>
  scanStructure({ text: raw, holes: expressionSpans(raw) });
