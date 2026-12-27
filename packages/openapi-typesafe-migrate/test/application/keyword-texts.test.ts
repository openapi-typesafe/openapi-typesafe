import { describe, expect, it } from "vitest";
import { lexShell } from "../../src/domain/shell-lexer/shell-lexer.js";
import { parseShell } from "../../src/domain/shell-parser/shell-parser.js";
import { READER_FILES, stepsOf } from "../support/reader-growth-cases.js";

/**
 * A class guard for texts made only of shell keywords and operators (ADR-048, "Fail closed",
 * the empty pipeline). A lone `!` or `time` parsed as a pipeline with no command, and the
 * readers of written text took its first command without a check, so 243 real projects crashed
 * (2026-12-25). Every such short text, alone or beside a generator command, must parse and pass
 * through every reader of shell text without an error.
 */

const KEYWORD_TEXTS = [
  "!",
  "! !",
  "time",
  "time -p",
  "time !",
  "! time",
  "coproc",
  "coproc x",
  "{",
  "}",
  "{ }",
  "( )",
  "(",
  ")",
  ";",
  ";;",
  "&",
  "&&",
  "||",
  "|",
  "|&",
  "if",
  "then",
  "fi",
  "do",
  "done",
  "case",
  "esac",
  "in",
  "for",
  "while",
  "until",
  "select",
  "function",
  "[[",
  "]]",
  "elif",
  "else",
  "time;",
  "!;",
  "! &&",
  "time ||",
  "! |",
  "time &",
  "true && !",
  "true || time",
  "time | cat",
];
const GENERATOR = "npx openapi-typescript a.yaml -o x.ts";

/** The line lists of one keyword text: alone, after the generator, before it, and in `$(…)`. */
const placements = (text: string): string[][] => [
  [text],
  [GENERATOR, text],
  [text, GENERATOR],
  [`x=$(${text})`, GENERATOR],
  [`${GENERATOR} | ${text}`],
];

describe("parseShell over texts of keywords and operators", () => {
  it.each(KEYWORD_TEXTS.flatMap((one) => KEYWORD_TEXTS.map((other) => `${one} ${other}`)))(
    "parseShell reads %j without an error",
    (text) => {
      const { tokens } = lexShell({ text });

      expect(() => parseShell(text, tokens)).not.toThrow();
    },
  );
});

describe("migrateProject over texts of keywords and operators", () => {
  it.each(Object.keys(READER_FILES))(
    "migrateProject reads them in %s without an error",
    async (reader) => {
      const file = READER_FILES[reader];
      const runs = KEYWORD_TEXTS.flatMap(placements).map((lines) => stepsOf(file?.(lines) ?? {}));

      const results = await Promise.allSettled(runs);

      const failed = results.flatMap((result, index) =>
        result.status === "rejected" ? [[index, String(result.reason)]] : [],
      );
      expect(failed).toEqual([]);
    },
  );
});
