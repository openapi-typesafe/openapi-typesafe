import { describe, expect, it } from "vitest";
import {
  findInvocations,
  MAX_SCRIPT_DEPTH,
} from "../../../src/domain/shell-invocations/invocation-finder.js";

/** The InvocationFinder of ADR-048 step 2: which simple commands a text runs, in order. */

const commandsOf = (text: string): string[] =>
  findInvocations(text).invocations.map(({ words }) => words.map((word) => word.value).join(" "));

describe("findInvocations", () => {
  it.for([
    ["a && b | c", ["a", "b", "c"]],
    ["if a; then b; else c; fi", ["a", "b", "c"]],
    ["while a; do b; done; until c; do d; done", ["a", "b", "c", "d"]],
    ["for i in $(seq 2); do a; done", ["seq 2", "a"]],
    ["case $(x) in $(y)) a;; esac", ["x", "y", "a"]],
    ["f() { a; }; (b) > $(c)", ["a", "b", "c"]],
    ["echo $(a $(b))", ["echo $(a $(b))", "a $(b)", "b"]],
    ["echo `a`", ["echo `a`", "a"]],
    [`echo \${X:-a b} \${Y}`, [`echo \${X:-a b} \${Y}`, "a b"]],
    ["sh -c 'a; b'", ["sh -c a; b", "a", "b"]],
    ['concurrently "a && b"', ["concurrently a && b", "a", "b"]],
    ["GEN='a b' c", ["GEN=a b c", "a b"]],
    ["A=(a b)", ["A=(a b)", "a b"]],
    ["python3 -c 'import x; x()'", ["python3 -c import x; x()"]],
    ["cat <<E | sh\na \\$X\nE", ["cat", "sh", "a $X"]],
    ["cat <<'E' | sh\na \\$X\nE", ["cat", "sh", "a $X"]],
    ["bash -e <<E\na\nE", ["bash -e", "a"]],
    ["cat <<E\na\nE", ["cat"]],
    ["{ a; } <<E\nb\nE", ["a"]],
    [">o", []],
    ["cat <<E | sh", ["cat", "sh"]],
    ["coproc n { a; }; coproc b c", ["a", "b c"]],
    ["select x in $(a); do b; done", ["a", "b"]],
    [`echo \${X:+a b}`, [`echo \${X:+a b}`, "a b"]],
    ['"a b" c', ["a b c"]],
    ["echo $(( $(a) + `b` ))", ["echo $(( $(a) + `b` ))", "a", "b"]],
    ["((x = $(a)))", ["((x = $(a)))", "a"]],
    ["for ((i=$(a); i<1; i++)); do b; done", ["a", "b"]],
    [`echo \${x[$(a)]} \${y#$(b)}`, [`echo \${x[$(a)]} \${y#$(b)}`, "a", "b"]],
    ["a[$(b)]=1", ["a[$(b)]=1", "b"]],
    ["cat <<E\n$(a) `b`\nE", ["cat", "a", "b"]],
    ["cat <<'E'\n$(a)\nE", ["cat"]],
    ["cat <<E\n$(a 'b c')\nE", ["cat", "a b c", "b c"]],
    [`sh -c "sh -c 'x $(a) y'"`, ["sh -c sh -c 'x $(a) y'", "a", "sh -c x $(a) y", "x $(a) y"]],
    ['python3 -c "$(a)"', ["python3 -c $(a)", "a"]],
    ['sh -c "b $(a)"', ["sh -c b $(a)", "a", "b $(a)"]],
  ] as const)("finds the commands of %j", ([text, expected]) => {
    expect(commandsOf(text)).toEqual(expected);
  });

  it("places a word of a quote-removed script where each character is written", () => {
    const [, inner] = findInvocations("sh -c 'a'\"b\"").invocations;

    expect(inner?.words[0]).toMatchObject({ value: "ab", start: 7, end: 11, written: [7, 10] });
  });

  it("names a word of a here-document by the Source from its first character to its last", () => {
    const text = "cat <<E | sh\nx\\$Y z\nE";
    const word = findInvocations(text).invocations[2]?.words[0];

    expect(word && [word.value, text.slice(word.start, word.end), word.written]).toEqual([
      "x$Y",
      "x\\$Y",
      undefined,
    ]);
  });

  it("names a word of a backquote's script by the Source from its first character to its last", () => {
    const text = "echo `x\\$Y`";
    const word = findInvocations(text).invocations[1]?.words[0];

    expect(word && [word.value, text.slice(word.start, word.end), word.written]).toEqual([
      "x$Y",
      "x\\$Y",
      undefined,
    ]);
  });

  it("reads the words of an array list as the shell splits them", () => {
    const [, inner] = findInvocations("A=(npx 'b c')").invocations;

    expect(inner?.words.map((word) => word.value)).toEqual(["npx", "b c"]);
  });

  it("reads a script nested as deep as the limit", () => {
    const text = `${"$(a ".repeat(MAX_SCRIPT_DEPTH)}b${")".repeat(MAX_SCRIPT_DEPTH)}`;

    expect(findInvocations(text).unread).toEqual([]);
  });

  it("lists text after a syntax error as unread, placed in the Source", () => {
    const { invocations, unread } = findInvocations("a\nb )\nc");

    expect([invocations.length, unread]).toMatchObject([
      1,
      [
        {
          local: { start: 2, end: 7 },
          span: { start: 2, end: 7 },
          text: "b )\nc",
          reason: "syntax",
        },
      ],
    ]);
  });

  // The limit is written out, so a change of MAX_SCRIPT_DEPTH breaks this test.
  it.for([
    [16, []],
    [17, ["depth"]],
  ] as const)("reads %i nested scripts up to the limit and no deeper", ([depth, reasons]) => {
    const text = `${"$(a ".repeat(depth)}b${")".repeat(depth)}`;

    expect([MAX_SCRIPT_DEPTH, findInvocations(text).unread.map(({ reason }) => reason)]).toEqual([
      16,
      reasons,
    ]);
  });

  // The words of a parameter expansion hold no commands, but they are read to the same limit.
  it.for([
    [16, []],
    [17, ["depth"]],
  ] as const)("reads %i nested parameter expansions up to the limit", ([depth, reasons]) => {
    const text = `echo ${"${a#".repeat(depth)}x${"}".repeat(depth)}`;

    expect(findInvocations(text).unread.map(({ reason }) => reason)).toEqual(reasons);
  });

  it("keeps an expansion of the shell outside as a hole of the script inside", () => {
    const text = `sh -c "a 'b$V' $(c)"`;
    const inner = findInvocations(text).invocations.find(({ words }) => words[0]?.value === "a");

    expect(
      inner?.script.holes.map(({ start, end }) => inner.script.text.slice(start, end)),
    ).toEqual(["$V", "$(c)"]);
  });
});
