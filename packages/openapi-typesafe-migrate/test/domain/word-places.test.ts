import { describe, expect, it } from "vitest";
import { commandStepMessage } from "../../src/application/command-step-messages.js";
import { migrateCommandLines } from "../../src/domain/script-migration.js";
import { PARSED_COMMAND_READER } from "../../src/domain/shell-policy/parsed-commands.js";
import {
  movedWord,
  placedSpan,
  placedWord,
  unquotedRawText,
  writtenSpan,
} from "../../src/domain/word-places.js";

const migrate = (text: string) => migrateCommandLines(text, "gen.sh");
const SPLIT_STEP = { kind: "split-flag", location: "gen.sh:1", flag: "-it" } as const;
const KEPT_NAME_STEP = {
  kind: "old-name-in-command",
  location: "gen.sh:1",
  word: "openapi-typescript",
} as const;
const word = (raw: string, start: number) => ({ raw, value: raw, start, end: start + raw.length });

describe("migrateCommandLines and nested command lines", () => {
  it.each([
    [
      "sh -c 'npx openapi-typescript '\"'\"'a.yaml'\"'\"' -it'\n",
      "sh -c 'npx openapi-typesafe '\"'\"'a.yaml'\"'\"' --immutable'\n",
    ],
    [
      "sh -c \"X='npx openapi-typescript'; \\$X b.yaml -it\"\n",
      "sh -c \"X='npx openapi-typesafe'; \\$X b.yaml --immutable\"\n",
    ],
    [
      'bash -c "npx \\"openapi-typescript\\" a.yaml -it"\n',
      'bash -c "npx \\"openapi-typesafe\\" a.yaml --immutable"\n',
    ],
  ])("migrateCommandLines renames the generator in the quoted script %s", (text, migrated) => {
    expect(migrate(text).text).toBe(migrated);
    expect(migrate(text).manualSteps).toEqual([]);
  });

  // The step names the word by the file's text from its first character to its last (ADR-048).
  it.each([
    ["sh -c 'npx openapi-'\"'\"'typescript'\"'\"' a.yaml'\n", "openapi-'\"'\"'typescript'\"'"],
    ["sh -c \"npx openapi-\"'typescript a.yaml'\n", "openapi-\"'typescript"],
  ])("migrateCommandLines reports an old name that quotes split in %s", (text, word) => {
    const migrated = migrate(text);

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([
      { kind: "old-name-in-command", location: "gen.sh:1", word },
    ]);
  });
});

describe("migrateCommandLines and quoted flags", () => {
  it.each([
    ["npx openapi-typescript a.yaml '-it'\n", "npx openapi-typesafe a.yaml '--immutable'\n"],
    [
      'npx openapi-typescript a.yaml "--redoc=r.yaml"\n',
      'npx openapi-typesafe a.yaml "--redocly=r.yaml"\n',
    ],
  ])("migrateCommandLines renames the quoted flag of %s", (text, migrated) => {
    expect(migrate(text).text).toBe(migrated);
  });

  // Atomic renames: the split flag blocks the rename, so the name is kept too. The step names
  // the flag as the file writes it, with the quotes of the outer layer.
  it.each([
    ["npx openapi-typescript a.yaml -i't'\n", "-i't'"],
    ["sh -c \"npx openapi-typescript a.yaml -\"'it'\n", "-\"'it'"],
    ["sh -c 'npx openapi-typescript a.yaml -'\"'\"'i'\"'\"'t'\n", "-'\"'\"'i'\"'\"'t"],
  ])("migrateCommandLines keeps the name and the split flag of %s", (text, blockedBy) => {
    const migrated = migrate(text);

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([{ ...KEPT_NAME_STEP, keptFlags: ["-it"], blockedBy }]);
  });

  // Atomic renames: the variable's flags block the rename, so the name is kept too.
  it("migrateCommandLines keeps the name before the quoted flag of a variable", () => {
    const text = "F=\"'-it'\"; npx openapi-typescript a.yaml $F\n";

    expect(migrate(text).manualSteps).toEqual([
      { ...KEPT_NAME_STEP, keptFlags: ["-it"], blockedBy: "$F" },
    ]);
  });

  it("commandStepMessage names the split flag and its new name", () => {
    expect(commandStepMessage(SPLIT_STEP)).toBe(
      "gen.sh:1: -it is an old flag of the generator that quotes split where it is written, " +
        "so it was kept: rename -it to --immutable",
    );
  });
});

describe("word places", () => {
  it("unquotedRawText places each kept character where it is written", () => {
    expect(unquotedRawText(word("a'b'c", 10), 0)).toEqual({
      text: "abc",
      offsets: [10, 12, 14],
      ends: [11, 13, 15],
    });
  });

  // A word split from other text than shell (an exec form item) may be one the lexer reads as
  // no word, such as a comment; its text is then kept as written.
  it("unquotedRawText keeps a word the lexer reads as a comment as it is written", () => {
    expect(unquotedRawText(word("#-it", 10), 1)).toEqual({
      text: "-it",
      offsets: [11, 12, 13],
      ends: [12, 13, 14],
    });
  });

  it("placedWord of a word read from a placed text keeps the offsets of its characters", () => {
    const placed = unquotedRawText(word("x='a b'c", 0), 2);
    const [, second] = PARSED_COMMAND_READER.placedCommands(placed)[0] ?? [];

    expect(second).toMatchObject({ start: 5, end: 8, raw: "bc", written: [5, 7] });
  });

  it("placedWord of a word in one piece has no written offsets", () => {
    const placed = { text: "ab", offsets: [5, 6], ends: [6, 7] };

    expect(placedWord(word("ab", 0), placed)).toEqual(word("ab", 5));
  });

  it("movedWord moves the written offsets with the word", () => {
    const split = { ...word("ab", 0), written: [0, 2] };

    expect(movedWord(split, 3)).toEqual({ ...word("ab", 3), written: [3, 5] });
  });

  it.each([
    [[0, 1, 2], 3, { start: 0, end: 3 }],
    [[0, 2, 3], 3, undefined],
    [[4, 5, 7], 2, { start: 4, end: 6 }],
    [[], 1, undefined],
  ])("placedSpan of %j and %i is %j", (offsets, length, span) => {
    const ends = offsets.map((offset) => offset + 1);
    const placed = { text: "abc".slice(0, offsets.length), offsets, ends };

    expect(placedSpan(placed, length)).toEqual(span);
  });

  it.each([
    ["at the end", [0, 1, 2], [1, 2, 6]],
    ["at the start", [0, 4, 5], [4, 5, 6]],
    ["in the middle", [0, 1, 5], [1, 5, 6]],
  ])("placedSpan of a decoded character %s is undefined", (_where, offsets, ends) => {
    expect(placedSpan({ text: "-it", offsets, ends }, 3)).toBeUndefined();
  });

  it("unquotedRawText of an escape at the end of a flag ends past the escape", () => {
    const placed = unquotedRawText(word("$'-i\\x74'", 10), 0);

    expect(placed).toEqual({ text: "-it", offsets: [12, 13, 14], ends: [13, 14, 18] });
    expect(placedSpan(placed, 3)).toBeUndefined();
  });

  it("writtenSpan of a word whose last character is decoded is undefined", () => {
    const decoded = { ...word("-it", 0), written: [2, 3, 4], writtenEnds: [3, 4, 8] };

    expect(writtenSpan(decoded, 0, 3)).toBeUndefined();
    expect(writtenSpan(decoded, 0, 2)).toEqual({ start: 2, end: 4 });
  });

  it("writtenSpan of split characters is undefined and of characters in one piece is their span", () => {
    const split = { ...word("abc", 0), written: [0, 1, 3] };

    expect(writtenSpan(split, 0, 2)).toEqual({ start: 0, end: 2 });
    expect(writtenSpan(split, 0, 3)).toBeUndefined();
  });
});
