import { type DerivedText, DerivedTextBuilder } from "../source/source-map.js";
import type { BackquotePart } from "./word-parts.js";

/**
 * The script of a backquoted substitution (POSIX 2.6.3): the shell reads its body after taking
 * the backslash off `\\`, `` \` `` and `\$`; every other backslash stays. The script is a derived
 * text with a SourceMap, so its words map back to where the file writes them.
 */

const BACKSLASH = "\\";
const UNESCAPED: ReadonlySet<string> = new Set([BACKSLASH, "`", "$"]);

/** The script that the shell runs for a backquoted part of `source`. */
export function backquoteScript(source: string, part: BackquotePart): DerivedText {
  const builder = new DerivedTextBuilder(source);
  const { start, end } = part.body;
  let copied = start;
  for (let index = start; index < end; index++) {
    if (source[index] === BACKSLASH && UNESCAPED.has(source[index + 1] ?? "") && index + 1 < end) {
      builder.copy(copied, index);
      copied = index + 1;
      index++;
    }
  }
  builder.copy(copied, end);
  return builder.build();
}
