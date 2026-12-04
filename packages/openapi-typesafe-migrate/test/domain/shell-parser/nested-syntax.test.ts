import { describe, expect, it } from "vitest";
import { findInvocations } from "../../../src/domain/shell-invocations/invocation-finder.js";
import { lexShell } from "../../../src/domain/shell-lexer/shell-lexer.js";
import {
  MAX_LEXED_DEPTH,
  MAX_SUBST_DEPTH,
  type NestedParse,
  NestedSyntax,
} from "../../../src/domain/shell-parser/nested-syntax.js";
import { parseShell } from "../../../src/domain/shell-parser/shell-parser.js";

/** The syntax check of nested scripts (ADR-048 step 2), through the InvocationFinder. */

const unreadOf = (text: string): string[] =>
  findInvocations(text).unread.map((unread) => `${unread.reason} ${unread.text}`);

describe("nested scripts with a syntax error", () => {
  it.for([
    "X=$(a (b))",
    'echo "x $(a (b))"',
    `echo \${X:-$(a (b))}`,
    `echo \${X#$(a (b))}`,
    "echo $(( 1 + $(a (b)) ))",
    "cat <(a (b))",
    "echo $(echo $(a (b)))",
    "A=($(a (b)))",
    "declare A=(x $(a (b)))",
  ])("make the line of %j unread, as bash -n does", (text) => {
    expect(unreadOf(`ok\n${text}\nnpx x`)).toEqual([`syntax ${text}\nnpx x`]);
  });

  // bash 5 drops the line of an operator in an array list and runs the next lines.
  it.for(["A=(a; b)", "A=(a (b))"])(
    "make only the line of %j unread: bash runs the next",
    (text) => {
      expect(unreadOf(`ok\n${text}\nnpx x`)).toEqual([`syntax ${text}\n`]);
    },
  );

  it.for([
    ["echo `a (b)`\nnpx x", ["syntax a (b)"]],
    ["cat <<E | sh\na (b)\nE\nnpx x", ["syntax a (b)\n"]],
  ] as const)(
    "leave the line of %j read: bash parses that script only when it runs",
    ([text, expected]) => {
      const found = findInvocations(text);

      expect(unreadOf(text)).toEqual(expected);
      expect(found.invocations.at(-1)?.words.map((word) => word.value)).toEqual(["npx", "x"]);
    },
  );

  it("reads a substitution once, however many lines hold substitutions around it", () => {
    const text = `${"echo $(echo $(echo ok))\n".repeat(3)}npx x`;

    expect(findInvocations(text).invocations).toHaveLength(10);
  });
});

/** The check of the first word of a text, and how many scripts it parsed. */
function checkFirstWord(text: string): { hasError: boolean; parses: number } {
  let parses = 0;
  const parse: NestedParse = (...args) => {
    parses++;
    return parseShell(...args);
  };
  const lexed = lexShell({ text });
  const check = new NestedSyntax(text, parse).checkOf(lexed);
  const [word] = lexed.tokens;
  const parts = word?.kind === "word" ? word.parts : [];
  const checks = [check(parts), check(parts)];
  return { hasError: checks.every(Boolean), parses };
}

describe("NestedSyntax", () => {
  it("parses each substitution once, however often a word is checked", () => {
    expect(checkFirstWord("$(a $(b))")).toEqual({ hasError: false, parses: 2 });
  });

  it("reads substitutions as deep as its limit, and no deeper", () => {
    const nested = (depth: number) => `${"$(a ".repeat(depth)}(b${")".repeat(depth)}`;

    expect(checkFirstWord(nested(MAX_SUBST_DEPTH)).hasError).toBe(true);
    expect(checkFirstWord(nested(MAX_SUBST_DEPTH + 1)).hasError).toBe(false);
  });

  it("reads parameter words as deep as its limit, and no deeper", () => {
    const nested = (depth: number) => `${"${X:-".repeat(depth)}$(a (b))${"}".repeat(depth)}`;

    expect(checkFirstWord(nested(MAX_LEXED_DEPTH)).hasError).toBe(true);
    expect(checkFirstWord(nested(MAX_LEXED_DEPTH + 1)).hasError).toBe(false);
  });
});

describe("parseShell with a nested check", () => {
  it("checks each word once", () => {
    const checked: string[] = [];
    const text = "a b; c | d";
    const hasNestedError = () => {
      checked.push("word");
      return false;
    };

    parseShell(text, lexShell({ text }).tokens, { hasNestedError });

    expect(checked).toHaveLength(4);
  });
});
