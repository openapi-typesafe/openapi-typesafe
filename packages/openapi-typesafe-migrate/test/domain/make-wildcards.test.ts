import { describe, expect, it } from "vitest";
import {
  folderEntriesOf,
  hasWildcard,
  matchWildcard,
  UNREADABLE_FOLDER,
  type WildcardMatch,
} from "../../src/domain/make-wildcards.js";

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
