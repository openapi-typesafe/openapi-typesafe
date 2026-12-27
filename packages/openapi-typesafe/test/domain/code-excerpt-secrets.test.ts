import { parseYaml } from "@redocly/openapi-core";
import { describe, expect, it } from "vitest";
import {
  type ExcerptMark,
  hideExcerptSecrets,
  isExcerptMark,
} from "../../src/domain/code-excerpt-secrets.js";

/** The mark of the YAML parser's error for the text. */
function markOf(text: string): ExcerptMark {
  try {
    parseYaml(text);
  } catch (error) {
    const mark: unknown = (error as { mark?: unknown }).mark;
    if (isExcerptMark(mark)) {
      return mark;
    }
  }
  throw new Error("parseYaml should have failed with a mark");
}

const LONG_USER = "a".repeat(60);

describe("hideExcerptSecrets", () => {
  it("hideExcerptSecrets hides user info whose scheme the excerpt cut off", () => {
    const mark = markOf(`openapi: 3.1.0\nservers: [ {url: 'http://${LONG_USER}:SECRET@h/y'} ]]\n`);

    const shown = hideExcerptSecrets(mark);

    expect(mark.snippet).toContain(":SECRET@h/y");
    expect(shown).toBe(mark.snippet.replace(/ \.\.\. a+:SECRET@/, " ... ***@"));
  });

  it("hideExcerptSecrets cuts as the parser does when line numbers take two digits", () => {
    const before = Array.from({ length: 8 }, (_, index) => `a${index}: 1\n`).join("");
    const line = `servers: [ {url: 'http://${LONG_USER}:SECRET@h/y'} ]]\n`;
    const mark = markOf(`${before}${line}c: 1\nd: 1\n`);

    const shown = hideExcerptSecrets(mark);

    expect(mark.snippet).toContain(" 10 | ");
    expect(shown).toBe(mark.snippet.replace(/ \.\.\. a+:SECRET@/, " ... ***@"));
  });

  it.each([
    ["before", `b: ['http://tok:SECRET@h/y', ${"x, ".repeat(30)}]]\n`],
    ["after", `b: ]] '${"y".repeat(80)}' http://tok:SECRET@h/y\n`],
  ])("hideExcerptSecrets keeps a line whose secret is %s its window", (_name, line) => {
    const mark = markOf(`a: 1\n${line}`);

    expect(mark.snippet).not.toContain("SECRET");
    expect(hideExcerptSecrets(mark)).toBe(mark.snippet);
  });

  it("hideExcerptSecrets shows an empty query as hidden too", () => {
    const mark = markOf("a: 1\nb: 'http://h/?#x' ]\n");

    expect(hideExcerptSecrets(mark)).toBe(mark.snippet.replace("?#x", "?***#x"));
  });

  it("hideExcerptSecrets hides user info whose @ the excerpt cut off", () => {
    const mark = markOf(`a: 1\nb: ]] 'http://tok:${"S".repeat(100)}@h/y'\n`);

    const shown = hideExcerptSecrets(mark);

    expect(mark.snippet).toMatch(/'http:\/\/tok:S+ \.\.\./);
    expect(shown).toBe(mark.snippet.replace(/tok:S+ \.\.\./, "*** ..."));
  });

  it("hideExcerptSecrets hides the secrets of a line the excerpt does not cut", () => {
    const mark = markOf("a: 1\nb: 'http://tok:SECRET@h/y?k=SECRET' ]\n");

    expect(hideExcerptSecrets(mark)).toBe(
      mark.snippet.replaceAll("tok:SECRET", "***").replace("k=SECRET", "***"),
    );
  });

  it("hideExcerptSecrets keeps the tab arrows of the excerpt", () => {
    const mark = markOf("a: 1\nb:\t'http://tok:SECRET@h/y' ]\n");

    expect(hideExcerptSecrets(mark)).toContain("b:→'http://***@h/y' ]");
  });

  it("hideExcerptSecrets keeps an excerpt without secrets as it is", () => {
    const mark = markOf("a: 1\nb: 'http://h/y' ]\n");

    expect(hideExcerptSecrets(mark)).toBe(mark.snippet);
  });

  it("hideExcerptSecrets hides a line whole that is not cut as the parser cuts it", () => {
    const mark = markOf("a: 1\nb: 'http://h/y' ]\n");
    const changed = { ...mark, snippet: mark.snippet.replace("b: 'http", "b: 'xhttp") };

    expect(hideExcerptSecrets(changed)).toMatch(/^ *1 \| a: 1\n *2 \| \*\*\*\n-+\^/);
  });

  it("hideExcerptSecrets hides a line whole that the text does not have", () => {
    const mark = { buffer: "a: 1", position: 0, line: 0, snippet: " 7 | a: 1" };

    expect(hideExcerptSecrets(mark)).toBe(" 7 | ***");
  });

  it.each([
    [{ buffer: "a", position: 0, line: 0, snippet: "x" }, true],
    [{ buffer: "a", position: 0, line: 0 }, false],
    [{ buffer: 1, position: 0, line: 0, snippet: "x" }, false],
    [{ buffer: "a", position: "0", line: 0, snippet: "x" }, false],
    [{ buffer: "a", position: 0, line: "0", snippet: "x" }, false],
    [null, false],
    ["mark", false],
  ])("isExcerptMark(%j) is %j", (value, expected) => {
    expect(isExcerptMark(value)).toBe(expected);
  });
});
