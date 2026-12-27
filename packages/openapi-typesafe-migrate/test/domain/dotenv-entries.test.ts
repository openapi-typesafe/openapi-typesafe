import { parseEnv } from "node:util";
import { describe, expect, it } from "vitest";
import { dotenvEntries } from "../../src/domain/dotenv-entries.js";

/**
 * The entries of a dotenv file, read as Node's own parser reads it (`util.parseEnv`, which
 * `node --env-file` uses): quotes, comments, `export`, values over lines, `\r\n`.
 */

const TEXTS = [
  "GEN=npx openapi-typescript a.yaml -it\n",
  "GEN=npx openapi-typescript #x -it\n",
  'GEN="npx openapi-typescript a.yaml" # comment\n',
  "GEN='npx openapi-typescript a.yaml'\n",
  "NOTE=`openapi-typescript -it`\n",
  "export GEN=npx openapi-typescript\n",
  "GEN=a\r\nFLAGS=-it\r\n",
  'GEN="a\r\nb"\r\n',
  "GREETING=It's me\nGEN=x\n",
  "gen.cmd=npx openapi-typescript\n",
  "GEN-CMD=x\n",
  "GEN_CMD = npx openapi-typescript a.yaml\n",
  'GEN="npx openapi-typescript\n a.yaml -it"\n',
  'GEN="a\\nb"\nOTHER=c\n',
  'GEN="unclosed\nOTHER=c\n',
  "# comment\n\n  INDENTED=yes  \nNOEQUALS\n=nokey\n",
  "A=1\nA=2\n",
  'GEN="a \\"b\\" c"\n',
];

describe("dotenvEntries", () => {
  it.each(TEXTS)("reads %j as util.parseEnv does", (text) => {
    const read = Object.fromEntries(dotenvEntries(text).map(({ name, value }) => [name, value]));

    expect(read).toEqual(parseEnv(text));
  });

  it("marks only a one-line entry that sh and dotenv read alike as shell-alike", () => {
    const text = 'A="npx openapi-typescript"\nB=npx openapi-typescript\nC=plain\n';

    const alike = dotenvEntries(text).map(({ name, isShellAlike }) => [name, isShellAlike]);

    expect(alike).toEqual([
      ["A", true],
      ["B", false],
      ["C", true],
    ]);
  });
});
