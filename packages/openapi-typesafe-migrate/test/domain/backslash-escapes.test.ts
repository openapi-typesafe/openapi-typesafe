import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  type EscapeDialect,
  escapeAt,
} from "../../src/domain/shell-invocations/backslash-escapes.js";
import { bash5For } from "../support/bash-oracle.js";

/** The text a whole body decodes to, as the producer models read it. */
function decoded(body: string, dialect: EscapeDialect): string {
  let text = "";
  let copied = 0;
  for (let at = body.indexOf("\\"); at !== -1; at = body.indexOf("\\", copied)) {
    const found = escapeAt(body, at, dialect);
    text += body.slice(copied, at) + found.text;
    copied = found.next;
    if (found.isStop) {
      return text;
    }
  }
  return text + body.slice(copied);
}

/** What bash 5 writes for a body: as a printf format, or as the text of `echo -ne`. */
function bashWrites(bash: string, body: string, dialect: EscapeDialect): string {
  const quoted = `'${body.replaceAll("'", "'\\''")}'`;
  const command = dialect === "printf-format" ? `printf ${quoted}` : `echo -ne ${quoted}`;
  return spawnSync(bash, ["-c", command], { encoding: "utf8" }).stdout;
}

const BODIES: readonly string[] = [
  "a\\164b",
  "a\\0164b",
  "a\\01411",
  "a\\1411",
  "a\\x74b",
  "a\\x7",
  "a\\xg",
  "a\\u0074b",
  "a\\U00000074b",
  "a\\cb",
  "a\\qb",
  "a\\\\b",
  'a\\"b',
  "a\\?b",
  "a\\'b",
  "a\\e\\E\\a\\b\\f\\n\\r\\t\\vz",
  "end\\",
  "\\08",
  "\\0",
];

describe("escapeAt", () => {
  for (const dialect of ["printf-format", "echo"] as const) {
    it.for(BODIES)(`escapeAt reads %j as bash 5 does in ${dialect} text`, (body, context) => {
      const bash = bash5For(context);

      expect(decoded(body, dialect)).toBe(bashWrites(bash, body, dialect));
    });
  }

  it("escapeAt stops echo text at \\c and keeps it in a printf format", () => {
    expect(escapeAt("a\\cb", 1, "echo")).toEqual({ text: "", next: 4, isStop: true });
    expect(escapeAt("a\\cb", 1, "printf-format")).toEqual({ text: "\\c", next: 3, isStop: false });
  });

  it("escapeAt keeps a \\U past the last code point as written", () => {
    expect(escapeAt("\\U00110000", 0, "echo").text).toBe("\\U00110000");
  });
});
