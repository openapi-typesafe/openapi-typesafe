import { describe, expect, it } from "vitest";
import {
  ownParsedCommands,
  PARSED_COMMAND_READER,
} from "../../../src/domain/shell-policy/parsed-commands.js";

const values = (commands: readonly (readonly { readonly value: string }[])[]): string[][] =>
  commands.map((words) => words.map((word) => word.value));

describe("ownParsedCommands", () => {
  it.each([
    ["", []],
    ["npx openapi-typescript a.yaml", [["npx", "openapi-typescript", "a.yaml"]]],
    [
      "a x; b y",
      [
        ["a", "x"],
        ["b", "y"],
      ],
    ],
    ["a $(b c) d && e", [["a", "$(b c)", "d"], ["e"]]],
    ['sh -c "x; y"', [["sh", "-c", "x; y"]]],
    ['b "$(c; d)" e', [["b", "$(c; d)", "e"]]],
  ])("ownParsedCommands of %j gives the commands of the text itself", (text, expected) => {
    expect(values(ownParsedCommands(text))).toEqual(expected);
  });
});

describe("PARSED_COMMAND_READER", () => {
  it("PARSED_COMMAND_READER reads the commands inside substitutions too", () => {
    expect(values(PARSED_COMMAND_READER.commands("a $(b c)"))).toEqual([
      ["a", "$(b c)"],
      ["b", "c"],
    ]);
  });

  it("PARSED_COMMAND_READER places the words of a placed text where the text is", () => {
    const placed = { text: "a b", offsets: [10, 11, 12], ends: [11, 12, 13] };

    const [command] = PARSED_COMMAND_READER.placedCommands(placed);

    expect(command?.map((word) => word.start)).toEqual([10, 12]);
  });
});
