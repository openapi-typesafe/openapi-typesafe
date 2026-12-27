import { describe, expect, it } from "vitest";
import { includeValues } from "../../src/domain/make-include-values.js";
import { includedProjectPaths } from "../../src/domain/make-include-words.js";
import { readMakeLines } from "../../src/domain/make-lines.js";
import { expandedText } from "../../src/domain/make-value-texts.js";
import {
  type FolderListing,
  folderEntriesOf,
  UNREADABLE_FOLDER,
} from "../../src/domain/make-wildcards.js";

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

/** The text `$(name)` of a make reference. */
const use = (name: string): string => ["$(", name, ")"].join("");

/** The text of each variable at the end of a Makefile, as an include line reads it. */
const textsOf = (text: string) => includeValues()({ text, fileStarts: new Set() });

describe("expandedText and includeValues", () => {
  it.each([
    ["a simple value", lines("D := mk"), "mk"],
    ["a recursive value of a later one", lines("D = $(R)/mk", "R = ."), "./mk"],
    ["a simple value of an earlier one", lines("R := a", "D := $(R)/mk", "R := b"), "a/mk"],
    ["an appended value", lines("D := a.mk", "D += b.mk"), "a.mk b.mk"],
    ["a value continued by a backslash", lines("D := a.mk \\", "  b.mk"), "a.mk b.mk"],
    ["an escaped dollar", lines("D := a$$b"), "a$b"],
    ["a reference in braces", lines("R := x", ["D := $", "{R}"].join("")), "x"],
    ["a value of define", lines("define D", "x.mk", "endef"), "x.mk"],
    // A replacing assignment ends the history before it: an include or a branch there is gone.
    ["a value set after an unread include", lines(`include ${use("X")}`, "D := mk"), "mk"],
    ["a value set after a conditional", lines("ifdef X", "D := a", "endif", "D := mk"), "mk"],
    ["a value an override set first", lines("override D := mk", "D := b"), "mk"],
    // An eval call that is a plain line of its own runs in order, as the line it holds.
    ["a value of an eval line", lines("$(eval D := mk)"), "mk"],
    ["a value that an eval line sets again", lines("D := mk", "$(eval D := b)"), "b"],
  ])("includeValues gives %s", (_, text, value) => {
    expect(textsOf(text)("D")).toBe(value);
  });

  it.each([
    ["an unset variable", lines("X := 1")],
    ["a value from the environment", lines("D ?= mk")],
    ["a branch of a conditional", lines("ifdef X", "D := a", "else", "D := b", "endif")],
    ["the output of a shell", lines("D != echo mk")],
    ["a function call", lines("D := $(dir x/y)")],
    ["a substitution", lines("R := a.c", "D := $(R:.c=.mk)")],
    ["a variable that references itself", lines("D = $(D) x")],
    ["a computed name", lines("N := R", "R := x", `D := $(${use("N")})`)],
    ["a value of eval", lines(`$(eval D := ${use("X")})`)],
    ["an immediate recursive value", lines("D :::= mk")],
    ["an unclosed reference", lines("R := x", "D := $(RR")],
    ["text appended to a value from outside", lines("D += mk")],
    ["a value before an include the tool cannot read", lines("D := mk", `include ${use("X")}`)],
    ["a value that eval sets again", lines("D := mk", `$(eval D := ${use("X")})`)],
    ["a value that eval sets in a recipe", lines("D := mk", "a:", "\t$(eval D := b)")],
    [
      "a value set in a conditional after a plain one",
      lines("D := a", "ifdef X", "D := b", "endif"),
    ],
  ])("includeValues gives no text for %s", (_, text) => {
    expect(textsOf(text)("D")).toBeUndefined();
  });

  it("includeValues reads each new part of a growing text once", () => {
    const values = includeValues();
    const first = lines("D := a", "D += b");

    values({ text: first, fileStarts: new Set() });
    const value = values({ text: `${first}${lines("X := 1")}`, fileStarts: new Set() })("D");

    expect(value).toBe("a b");
  });

  it("includeValues reads an assignment for some targets as no value of the file", () => {
    expect(textsOf(lines("D := mk", "gen: D := b"))("D")).toBe("mk");
  });

  it("expandedText keeps a text without references", () => {
    expect(expandedText("a.mk b.mk", () => undefined)).toBe("a.mk b.mk");
  });
});

describe("includedProjectPaths", () => {
  const place = (text: string, onDisk: readonly string[] = []) => ({
    folder: "api",
    folderEntries: folderEntriesOf(onDisk),
    requestFolders: () => undefined,
    valueTexts: () => textsOf(text),
  });
  const wordsOf = (line: string) => readMakeLines(lines(line)).includes[0]?.paths ?? [];

  it("includedProjectPaths expands references, splits words and matches wildcards", () => {
    const text = lines("MKS := ../mk/*.mk b.mk");

    const paths = includedProjectPaths(
      wordsOf(`include ${use("MKS")} c.mk`),
      place(text, ["mk/a.mk"]),
    );

    expect(paths).toEqual({ paths: ["mk/a.mk", "api/b.mk", "api/c.mk"], unordered: [] });
  });

  it("includedProjectPaths names the files of a wildcard whose order make's locale sets", () => {
    const paths = includedProjectPaths(
      wordsOf("include b.mk ../mk/*.mk"),
      place("", ["mk/B.mk", "mk/a.mk"]),
    );

    expect(paths).toEqual({
      paths: ["api/b.mk", "mk/B.mk", "mk/a.mk"],
      unordered: [["mk/B.mk", "mk/a.mk"]],
    });
  });

  it.each([
    ["a reference without a known value", `include ${use("X")}/a.mk`],
    ["a path outside the project", "include ../../a.mk"],
    ["an absolute path", "include /etc/a.mk"],
    ["a path in the home folder", "include ~/a.mk"],
    ["a path in another user's home folder", "include ~user/a.mk"],
    ["a pattern in the home folder", "include ~/*.mk"],
  ])("includedProjectPaths knows no paths for %s", (_, line) => {
    expect(includedProjectPaths(wordsOf(line), place(""))).toBeUndefined();
  });

  it("includedProjectPaths asks for the folders a wildcard needs and knows no paths yet", () => {
    const requested: string[] = [];
    const waiting = {
      ...place(""),
      folderEntries: () => undefined,
      requestFolders: (folders: readonly string[]) => requested.push(...folders),
    };

    const paths = includedProjectPaths(wordsOf("include b.mk ../mk/*.mk"), waiting);

    expect({ paths, requested }).toEqual({ paths: undefined, requested: ["mk"] });
  });

  it("includedProjectPaths knows no paths when a folder a wildcard needs cannot be listed", () => {
    const unreadable = { ...place(""), folderEntries: (): FolderListing => UNREADABLE_FOLDER };

    expect(includedProjectPaths(wordsOf("include b.mk ../mk/*.mk"), unreadable)).toBeUndefined();
  });

  it("includedProjectPaths reads the values only for a line that references one", () => {
    const failing = {
      folder: "",
      folderEntries: folderEntriesOf([]),
      requestFolders: () => undefined,
      valueTexts: () => {
        throw new Error("read the values");
      },
    };

    expect(includedProjectPaths(wordsOf("include a.mk"), failing)).toEqual({
      paths: ["a.mk"],
      unordered: [],
    });
  });
});
