import { describe, expect, it } from "vitest";
import { includeValues } from "../../src/domain/make-include-values.js";
import { includedProjectPaths } from "../../src/domain/make-include-words.js";
import { readMakeLines } from "../../src/domain/make-lines.js";
import { expandedText } from "../../src/domain/make-value-texts.js";
import {
  type FolderListing,
  folderEntriesOf,
  hasWildcard,
  matchWildcard,
  UNREADABLE_FOLDER,
  type WildcardMatch,
} from "../../src/domain/make-wildcards.js";

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

/** The text `$(name)` of a make reference. */
const use = (name: string): string => ["$(", name, ")"].join("");

/** The text of each variable at the end of a Makefile, as an include line reads it. */
const textsOf = (text: string) => includeValues()({ text, fileStarts: new Set() });

/** The paths of a match whose files are known, in whichever order make reads them. */
const pathsOf = (match: WildcardMatch) =>
  match.kind === "paths" || match.kind === "unordered" ? match.paths : match.kind;

/** The files on disk that a wildcard matches, as a list of paths. */
const matched = (pattern: string, onDisk: readonly string[], special: readonly string[] = []) =>
  matchWildcard(pattern, folderEntriesOf(onDisk, special));

describe("matchWildcard", () => {
  const listed = [
    "mk/b.mk",
    "mk/a.mk",
    "mk/.hidden.mk",
    "mk/sub/c.mk",
    "mk/c.mk",
    "x.mk",
    "mk/é.mk",
  ];

  it.each([
    ["mk/[ab].mk", ["mk/a.mk", "mk/b.mk"]],
    ["mk/[^a-zé].mk", ["mk/[^a-zé].mk"]],
    ["mk/.*.mk", ["mk/.hidden.mk"]],
    ["*/[ab].mk", ["mk/a.mk", "mk/b.mk"]],
    ["mk/*/*.mk", ["mk/sub/c.mk"]],
    ["mk/\\*.mk", ["mk/\\*.mk"]],
    ["mk/[a.mk", ["mk/[a.mk"]],
    ["mk[/]a.mk", ["mk[/]a.mk"]],
    ["none/*.mk", ["none/*.mk"]],
  ])("matchWildcard matches %s as make's glob does", (pattern, paths) => {
    expect(pathsOf(matched(pattern, listed))).toEqual(paths);
  });

  it("matchWildcard sorts names whose order is the same in every locale", () => {
    const onDisk = ["mk/b.mk", "mk/a2.mk", "mk/a10.mk", "mk/C.mk", "mk/D.mk"];

    const paths = ["mk/a10.mk", "mk/a2.mk"];
    expect(matched("mk/a*.mk", onDisk)).toEqual({ kind: "paths", paths });
  });

  it.each([
    ["mk/?.mk", "one character, not one byte"],
    ["mk/??.mk", "two bytes, not one character"],
    ["mk/[!ab].mk", "one character, not one byte"],
    ["mk/[!abc]?.mk", "two bytes, not one character"],
  ])("matchWildcard does not know if %s matches é.mk, %s", (pattern) => {
    const onDisk = ["mk/a.mk", "mk/é.mk", "mk/é/c.mk"];

    expect(matched(pattern, onDisk)).toEqual({ kind: "unknown" });
  });

  it.each([
    ["? and a name outside the Basic Multilingual Plane", "mk/?.mk", ["mk/\u{1F600}.mk"], []],
    ["a folder name before the last and a special entry", "mk/?/c.mk", [], ["mk/\u00e9"]],
  ])("matchWildcard does not know what %s match", (_, pattern, onDisk, special) => {
    expect(matched(pattern, onDisk, special)).toEqual({ kind: "unknown" });
  });

  it.each([
    ["an unclosed [ with a *", "mk/[a*.mk"],
    ["an unclosed [ after a ?", "mk/?[a.mk"],
    ["a POSIX class", "mk/[[:alpha:]].mk"],
    ["a collating symbol", "mk/[[.a.]].mk"],
    ["an escaped ] in a class", "mk/[\\]].mk"],
    ["an escaped - in a class", "mk/[a\\-z].mk"],
    ["a ] first in a class", "mk/[]a].mk"],
    ["a ] first in a negated class", "mk/[!]].mk"],
  ])(
    "matchWildcard does not know what %s matches, as glob implementations differ",
    (_, pattern) => {
      expect(matched(pattern, ["mk/a.mk", "mk/].mk"])).toEqual({ kind: "unknown" });
    },
  );

  it("matchWildcard matches a non-ASCII name that each way of matching agrees on", () => {
    const onDisk = ["mk/a.mk", "mk/é.mk", "mk/é/c.mk"];

    expect(matched("mk/é/?.mk", onDisk)).toEqual({ kind: "paths", paths: ["mk/é/c.mk"] });
    const both = ["mk/é", "mk/é.mk"];
    expect(matched("mk/[é]*", onDisk)).toEqual({ kind: "paths", paths: both });
  });

  it.each([
    ["digits", ["mk/9.mk", "mk/10.mk"], ["mk/10.mk", "mk/9.mk"]],
    ["one name the start of the other", ["mk/ab", "mk/a"], ["mk/a", "mk/ab"]],
    ["digits after the same letters", ["mk/ab2", "mk/ab1"], ["mk/ab1", "mk/ab2"]],
  ])("matchWildcard sorts names that differ first in %s", (_, onDisk, paths) => {
    expect(matched("mk/*", onDisk)).toEqual({ kind: "paths", paths });
  });

  it.each([
    ["a mark and a dot", ["mk/a-b.mk", "mk/a.mk"]],
    ["a letter and a dot", ["mk/ab.mk", "mk/a.mk"]],
    ["one letter in two cases", ["mk/b.mk", "mk/B.mk"]],
    ["a letter and a digit", ["mk/a.mk", "mk/1.mk"]],
    // Lithuanian sorts y before j, Estonian z before t, Czech ch after h, and most locales
    // B after a.
    ["two lower-case letters", ["mk/y.mk", "mk/j.mk"]],
    ["two letters in different cases", ["mk/a.mk", "mk/B.mk"]],
    ["two upper-case letters", ["mk/Z.mk", "mk/T.mk"]],
  ])(
    "matchWildcard gives names that differ first in %s in an order make's locale sets",
    (_, onDisk) => {
      expect(matched("mk/*", onDisk)).toEqual({ kind: "unordered", paths: [...onDisk].sort() });
    },
  );

  it.each([
    ["a non-ASCII name", ["mk/é.mk", "mk/f.mk"]],
    ["names that differ in case", ["mk/B.mk", "mk/a.mk"]],
    ["a name and its start with a digit", ["mk/a.mk", "mk/a1.mk"]],
  ])("matchWildcard gives %s in an order make's locale sets", (_, onDisk) => {
    expect(matched("mk/*.mk", onDisk)).toEqual({ kind: "unordered", paths: [...onDisk].sort() });
  });

  it.each([
    ["mk/[a.mk", ["mk/a"], ["mk/[a.mk"]],
    ["mk/\\*.mk", ["mk/*.mk", "mk/a.mk"], ["mk/*.mk"]],
    ["mk?a.mk", ["mk/a.mk"], ["mk?a.mk"]],
  ])("matchWildcard matches %s in %j as glob does", (pattern, files, paths) => {
    expect(matched(pattern, files)).toEqual({ kind: "paths", paths });
  });

  it.each([
    ["a link or a pipe", "mk/*.mk", ["mk/a.mk"], ["mk/b.mk"], ["mk/a.mk", "mk/b.mk"]],
    ["a folder", "mk/*", ["mk/a.mk", "mk/sub/c.mk"], [], ["mk/a.mk", "mk/sub"]],
    ["no special entry it does not match", "mk/*.mk", ["mk/a.mk"], ["mk/fifo"], ["mk/a.mk"]],
  ])("matchWildcard gives %s that the last name matches", (_, pattern, onDisk, special, paths) => {
    expect(pathsOf(matched(pattern, onDisk, special))).toEqual(paths);
  });

  it("matchWildcard knows no files when a link matches a folder name", () => {
    expect(matched("*/a.mk", ["mk/a.mk"], ["out"])).toEqual({ kind: "unknown" });
  });

  it("matchWildcard asks for the folders it needs from the folder before the wildcard", () => {
    const entries = folderEntriesOf(["mk/sub/a.mk", "mk/top/b.mk"]);
    const listedOnly = (folder: string) => (folder === "mk" ? entries(folder) : undefined);

    expect(matchWildcard("mk/*/*.mk", listedOnly)).toEqual({
      kind: "pending",
      folders: ["mk/sub", "mk/top"],
    });
  });

  it("matchWildcard knows no files when a folder it needs cannot be listed", () => {
    expect(matchWildcard("mk/*.mk", () => UNREADABLE_FOLDER)).toEqual({ kind: "unknown" });
  });

  it.each([
    ["mk/*.mk", true],
    ["mk/a?.mk", true],
    ["mk/[ab].mk", true],
    ["mk/\\*.mk", false],
    ["mk/a.mk", false],
  ])("hasWildcard tells whether %s holds a wildcard", (word, isWildcard) => {
    expect(hasWildcard(word)).toBe(isWildcard);
  });
});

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
    ["a value of eval", lines("$(eval D := mk)")],
    ["an immediate recursive value", lines("D :::= mk")],
    ["an unclosed reference", lines("R := x", "D := $(RR")],
    ["text appended to a value from outside", lines("D += mk")],
    ["a value before an include the tool cannot read", lines("D := mk", `include ${use("X")}`)],
    ["a value that eval sets again", lines("D := mk", "$(eval D := b)")],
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
