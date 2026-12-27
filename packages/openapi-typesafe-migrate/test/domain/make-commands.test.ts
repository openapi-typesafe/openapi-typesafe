import { describe, expect, it } from "vitest";
import { allLines } from "../../src/domain/make-file-lines.js";
import { makeCommands, makefileCommands } from "../../src/domain/make-scripts/make-commands.js";
import { makeText } from "../../src/domain/make-scripts/make-text.js";

/** The commands of the whole of `text`, each word as its value and its place in `text`. */
const commandsOf = (text: string) =>
  makeCommands(makeText(text), [{ start: 0, end: text.length }]).map((command) =>
    command.map(({ value, start, end, written }) => ({ value, start, end, written })),
  );

describe("makeCommands", () => {
  it("makeCommands places each word of one stretch at its span in the make text", () => {
    const text = "npx openapi-typescript $(SPEC); echo $$HOME";

    const commands = commandsOf(text);

    expect(commands.map((command) => command.map(({ value }) => value))).toEqual([
      ["npx", "openapi-typescript", "$(SPEC)"],
      ["echo", "$HOME"],
    ]);
    expect(commands[1]?.[1]).toEqual({
      value: "$HOME",
      start: text.indexOf("$$HOME"),
      end: text.length,
      written: undefined,
    });
  });

  it("makeCommands places a quoted word at the stretch that writes it", () => {
    const text = 'npx open"api"-typescript';

    const word = commandsOf(text)[0]?.[1];

    expect(word).toEqual({
      value: "openapi-typescript",
      start: text.indexOf("open"),
      end: text.length,
      written: undefined,
    });
  });

  it("makeCommands gives a word of an inner script where each of its characters is written", () => {
    const text = "sh -c 'npx open'\"api-typescript\"";

    const word = commandsOf(text)[1]?.[1];

    expect(word?.value).toBe("openapi-typescript");
    expect(word?.written?.map((offset) => text[offset]).join("")).toBe("openapi-typescript");
  });

  it("makefileCommands reads a recipe line without the tab that make drops after a join", () => {
    const text = "gen:\n\t@npx open\\\n\tapi-typescript a.yaml\n";
    const { lines } = allLines({ text, fileStarts: new Set([0]) });

    const words = makefileCommands(text, lines)[0];

    expect(words?.map(({ value }) => value)).toEqual(["npx", "openapi-typescript", "a.yaml"]);
    expect(words?.[1]?.written?.map((offset) => text[offset]).join("")).toBe(
      "open\\\napi-typescript",
    );
  });

  it("makefileCommands reads the value of an assignment without one that eval text holds", () => {
    const text = "define RULE\nGEN := npx openapi-typescript\nendef\nA = x $(eval $(RULE))\n";
    const { lines } = allLines({ text, fileStarts: new Set([0]) });

    const commands = makefileCommands(text, lines).map((command) => command.map((w) => w.value));

    expect(commands).toEqual([
      ["npx", "openapi-typescript"],
      ["x", "$(eval $(RULE))"],
    ]);
  });

  it("makeCommands reads only the ranges it is given, each from its own start", () => {
    const text = "A := npx openapi-typescript\nB := $(if x,pnpm dlx y)\n";
    const ranges = [
      { start: text.indexOf("npx"), end: text.indexOf("\n") },
      { start: text.indexOf("pnpm"), end: text.indexOf(")") },
    ];

    const commands = makeCommands(makeText(text), ranges);

    expect(commands.map((command) => command.map(({ value }) => value))).toEqual([
      ["npx", "openapi-typescript"],
      ["pnpm", "dlx", "y"],
    ]);
  });
});
