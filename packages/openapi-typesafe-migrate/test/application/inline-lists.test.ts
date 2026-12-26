import { describe, expect, it } from "vitest";
import { InlineLists, type ListItem } from "../../src/application/inline-lists.js";

/**
 * The inline lists of a text no parser reads (JSON5, a broken JSON or YAML file): each list's
 * string items with their lines, comments between items skipped, a nested list read on its
 * own, and no items for a list that holds anything but strings.
 */

/** Every list the scan reads, in the order the lists open. */
function listsOf(text: string): (readonly ListItem[])[] {
  const lists: (readonly ListItem[])[] = [];
  new InlineLists(text).firstLine((items) => {
    lists.push(items);
    return undefined;
  });
  return lists;
}

describe("InlineLists", () => {
  it("firstLine reads the items of a list across lines, past each kind of comment", () => {
    const text =
      '{ cmd: [ # first\n  "npx", // runner\n  /* the generator */ "openapi-typescript",\n  a.yaml ] }';

    expect(listsOf(text)).toEqual([
      [
        { value: "npx", line: 2 },
        { value: "openapi-typescript", line: 3 },
        { value: "a.yaml", line: 4 },
      ],
    ]);
  });

  it("firstLine reads a nested list on its own and no items for the outer one", () => {
    expect(listsOf('[["npx", "openapi-typescript"], "b"]')).toEqual([
      [],
      [
        { value: "npx", line: 1 },
        { value: "openapi-typescript", line: 1 },
      ],
    ]);
  });

  it.each([
    ["an empty list", "[]"],
    ["an empty item", "[,]"],
    ["items with no separator", '["a" "b"]'],
    ["a list the text ends in", '["a", '],
    ["a comment the text ends in", '["a", /* open'],
  ])("firstLine reads no items in %s", (_, text) => {
    expect(listsOf(text)).toEqual([[]]);
  });

  it("firstLine gives the first line its reader finds and stops there", () => {
    const text = '["a"]\n["npx",\n "openapi-typescript"]\n["openapi-typescript"]';
    const seen: string[] = [];

    const line = new InlineLists(text).firstLine((items) => {
      seen.push(items.map(({ value }) => value).join(" "));
      return items.find(({ value }) => value === "openapi-typescript")?.line;
    });

    expect(line).toBe(3);
    expect(seen).toEqual(["a", "npx openapi-typescript"]);
  });

  it("firstLine keeps an escaped quote inside a quoted item", () => {
    expect(listsOf(String.raw`["say \"hi\"", 'x']`)).toEqual([
      [
        { value: String.raw`say \"hi\"`, line: 1 },
        { value: "x", line: 1 },
      ],
    ]);
  });
});
