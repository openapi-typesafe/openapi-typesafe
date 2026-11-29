import { type DerivedText, DerivedTextBuilder } from "../source/source-map.js";
import { BACKSLASH } from "./shell-syntax.js";
import type { BackquotePart } from "./word-parts.js";

/**
 * The script of a backquoted substitution (POSIX 2.6.3): the shell reads its body after taking
 * the backslash off `\\`, `` \` `` and `\$`, and inside double quotes off `\"` too; every
 * other backslash stays. The script is a derived
 * text with a SourceMap, so its words map back to where the file writes them.
 */

const UNESCAPED: ReadonlySet<string> = new Set([BACKSLASH, "`", "$"]);
const UNESCAPED_IN_DOUBLE_QUOTES: ReadonlySet<string> = new Set([...UNESCAPED, '"']);

/** The script that the shell runs for a backquoted part of `source`. */
export function backquoteScript(source: string, part: BackquotePart): DerivedText {
  const builder = new DerivedTextBuilder(source, part.body.start);
  const { start, end } = part.body;
  const unescaped = part.isInDoubleQuotes ? UNESCAPED_IN_DOUBLE_QUOTES : UNESCAPED;
  let copied = start;
  for (let index = start; index < end; index++) {
    if (source[index] === BACKSLASH && unescaped.has(source[index + 1] ?? "") && index + 1 < end) {
      builder.copy(copied, index);
      copied = index + 1;
      index++;
    }
  }
  builder.copy(copied, end);
  return builder.build();
}
