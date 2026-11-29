import { describe, expect, it } from "vitest";
import { MigrationBugError } from "../../../src/domain/migration-bug.js";
import { backquoteScript } from "../../../src/domain/shell-lexer/backquote-scripts.js";
import { lexShell, nestedTokens, wordsOf } from "../../../src/domain/shell-lexer/shell-lexer.js";
import type { WordPart } from "../../../src/domain/shell-lexer/word-parts.js";
import { sourceSpan } from "../../../src/domain/source/source-map.js";
import { renderTokens } from "./render-tokens.js";

const lexed = (text: string): string[] => renderTokens(text, lexShell({ text }).tokens);

describe("lexShell", () => {
  it.each<[string, string[]]>([
    ["npx  a", ["literal[npx]", "literal[a]"]],
    [
      `npx a"b"'c'$V\${X}`,
      [
        "literal[npx]",
        `literal[a]+double-quoted["b"]{literal[b]}+single-quoted['c']+param[$V]+param[\${X}]`,
      ],
    ],
    [
      "a $1$@$- $ b$",
      ["literal[a]", "param[$1]+param[$@]+param[$-]", "literal[$]", "literal[b]+literal[$]"],
    ],
    ["a\\ b", ["literal[a]+escape[\\ ]+literal[b]"]],
    ["a \\\nb", ["literal[a]", "literal[b]"]],
    ["a\\\nb c\\\r\nd", ["literal[a]+literal[b]", "literal[c]+literal[d]"]],
    ["a\\", ["literal[a]+escape[\\]"]],
  ])("reads %j into words of parts", (text, tokens) => {
    expect(lexed(text)).toEqual(tokens);
  });

  it.each<[string, string[]]>([
    [
      "a 2>&1 >>f &&b||c;;",
      [
        "literal[a]",
        "literal[2]",
        "op[>&]",
        "literal[1]",
        "op[>>]",
        "literal[f]",
        "op[&&]",
        "literal[b]",
        "op[||]",
        "literal[c]",
        "op[;;]",
      ],
    ],
    [
      "a;&b;;&c|&d&>e&>>f<<<g<>h>|i<&j",
      [
        "literal[a]",
        "op[;&]",
        "literal[b]",
        "op[;;&]",
        "literal[c]",
        "op[|&]",
        "literal[d]",
        "op[&>]",
        "literal[e]",
        "op[&>>]",
        "literal[f]",
        "op[<<<]",
        "literal[g]",
        "op[<>]",
        "literal[h]",
        "op[>|]",
        "literal[i]",
        "op[<&]",
        "literal[j]",
      ],
    ],
    ["(a) {b;}", ["op[(]", "literal[a]", "op[)]", "literal[{b]", "op[;]", "literal[}]"]],
    ["a # c d\nb", ["literal[a]", "op[⏎]", "literal[b]"]],
    ["a#b # c", ["literal[a#b]"]],
  ])("reads the operators and comments of %j", (text, tokens) => {
    expect(lexed(text)).toEqual(tokens);
  });

  it.each<[string, string[]]>([
    [
      "echo $(case x in x) a;; esac) b",
      ["literal[echo]", "subst[$(case x in x) a;; esac)]", "literal[b]"],
    ],
    [
      "echo $(case x in (x) a;; y|z) b;; esac) c",
      ["literal[echo]", "subst[$(case x in (x) a;; y|z) b;; esac)]", "literal[c]"],
    ],
    [
      "echo $(case $(a) in x) a;& *) b;;& esac)",
      ["literal[echo]", "subst[$(case $(a) in x) a;& *) b;;& esac)]"],
    ],
    ["echo $(echo case x in x) y", ["literal[echo]", "subst[$(echo case x in x)]", "literal[y]"]],
    ['A=(a "b)" c) d', ['literal[A=]+array-list[(a "b)" c)]', "literal[d]"]],
    [
      "f() { a; }",
      ["literal[f]", "op[(]", "op[)]", "literal[{]", "literal[a]", "op[;]", "literal[}]"],
    ],
    ["echo $((1+2)) $((cd x); y)", ["literal[echo]", "arith[$((1+2))]", "subst[$((cd x); y)]"]],
    ['echo $(( (1)+"2" ))', ["literal[echo]", 'arith[$(( (1)+"2" ))]']],
    ["x`a \\` b`y", ["literal[x]+backquote[`a \\` b`]+literal[y]"]],
    ["echo $(# c )\n) z", ["literal[echo]", "subst[$(# c )⏎)]", "literal[z]"]],
    ["diff <(a) >(b)", ["literal[diff]", "subst[<(a)]", "subst[>(b)]"]],
    [
      "echo $'a\\'b' $\"x\"",
      ["literal[echo]", "single-quoted[$'a\\'b']", 'double-quoted[$"x"]{literal[x]}'],
    ],
    [
      `echo "\${x:-'}'}" y`,
      ["literal[echo]", `double-quoted["\${x:-'}'}"]{param[\${x:-'}'}]}`, "literal[y]"],
    ],
    [`echo \${x:-"}"} y`, ["literal[echo]", `param[\${x:-"}"}]`, "literal[y]"]],
    [
      'echo "$(a "b")" c',
      ["literal[echo]", 'double-quoted["$(a "b")"]{subst[$(a "b")]}', "literal[c]"],
    ],
    [
      "echo \"a\\$b\\q`c`$1\" '\\'",
      [
        "literal[echo]",
        'double-quoted["a\\$b\\q`c`$1"]{literal[a] escape[\\$] literal[b\\q] backquote[`c`] param[$1]}',
        "single-quoted['\\']",
      ],
    ],
    ["echo $(a $(b) `c`)", ["literal[echo]", "subst[$(a $(b) `c`)]"]],
  ])("reads the nested piece of %j whole", (text, tokens) => {
    expect(lexed(text)).toEqual(tokens);
  });

  it.each<[string, string[]]>([
    [`echo \${V\nnpx x`, ["literal[echo]", `param![\${V⏎npx x]`]],
    ["$((1", ["arith![$((1]"]],
    ["a $(b", ["literal[a]", "subst![$(b]"]],
    ["a `b", ["literal[a]", "backquote![`b]"]],
    ["a 'b", ["literal[a]", "single-quoted!['b]"]],
    ['a "b', ["literal[a]", 'double-quoted!["b]{literal[b]}']],
    ["A=(x", ["literal[A=]+array-list![(x]"]],
    ["a $'b", ["literal[a]", "single-quoted![$'b]"]],
    ["(a", ["op[(]", "literal[a]"]],
    ["a) b", ["literal[a]", "op[)]", "literal[b]"]],
  ])("runs the unclosed opener of %j to the end of the text", (text, tokens) => {
    expect(lexed(text)).toEqual(tokens);
  });

  it.each<[string, string[]]>([
    [
      "cat <<EOF | sh\nnpx x\nEOF\nz",
      [
        "literal[cat]",
        "op[<<]",
        "literal[EOF]",
        "op[|]",
        "literal[sh]",
        "op[⏎]",
        "bodies[npx x⏎EOF⏎]",
        "literal[z]",
      ],
    ],
    [
      "cat <<-'E'\n\tq\n\tE\n",
      ["literal[cat]", "op[<<-]", "single-quoted['E']", "op[⏎]", "bodies[\tq⏎\tE⏎]"],
    ],
    [
      'a <<A <<"B"\n1\nA\n2\nB\nc',
      [
        "literal[a]",
        "op[<<]",
        "literal[A]",
        "op[<<]",
        'double-quoted["B"]{literal[B]}',
        "op[⏎]",
        "bodies[1⏎A⏎2⏎B⏎]",
        "literal[c]",
      ],
    ],
    [
      "cat <<E\r\nx\r\nE\r\ny",
      ["literal[cat]", "op[<<]", "literal[E]", "op[⏎]", "bodies[x\r⏎E\r⏎]", "literal[y]"],
    ],
    ["cat <<E\nx\n", ["literal[cat]", "op[<<]", "literal[E]", "op[⏎]", "bodies[x⏎]"]],
    ["cat <<\\E\nx\nE", ["literal[cat]", "op[<<]", "escape[\\E]", "op[⏎]", "bodies[x⏎E]"]],
    ["x=$(cat <<E\n)\nE\n) y", ["literal[x=]+subst[$(cat <<E⏎)⏎E⏎)]", "literal[y]"]],
    ["cat <<< x\ny", ["literal[cat]", "op[<<<]", "literal[x]", "op[⏎]", "literal[y]"]],
  ])("reads the here-document bodies of %j as one token", (text, tokens) => {
    expect(lexed(text)).toEqual(tokens);
  });

  it("reads only the span it is given", () => {
    const text = "skip $(x) npx a $(b) skip";

    const { tokens } = lexShell({ text, span: { start: 10, end: 20 } });

    expect(renderTokens(text, tokens)).toEqual(["literal[npx]", "literal[a]", "subst[$(b)]"]);
  });

  it("reads a hole as one part of the word it is written in", () => {
    const text = "npx $(MAKE_BIN)/x a\"$(B)\" '$(C)'";
    const holes = [
      { start: 4, end: 15 },
      { start: 20, end: 24 },
      { start: 27, end: 31 },
    ];

    const { tokens } = lexShell({ text, holes });

    expect(renderTokens(text, tokens)).toEqual([
      "literal[npx]",
      "hole[$(MAKE_BIN)]+literal[/x]",
      'literal[a]+double-quoted["$(B)"]{hole[$(B)]}',
      "single-quoted['$(C)']",
    ]);
  });

  it("keeps a hole inside a here-document body as data of the body", () => {
    const text = "cat <<E\n$(X)\nE\n";

    const { tokens } = lexShell({ text, holes: [{ start: 8, end: 12 }] });

    expect(renderTokens(text, tokens)).toEqual([
      "literal[cat]",
      "op[<<]",
      "literal[E]",
      "op[⏎]",
      "bodies[$(X)⏎E⏎]",
    ]);
  });

  it.each([
    [[{ start: 3, end: 2 }]],
    [
      [
        { start: 0, end: 2 },
        { start: 1, end: 3 },
      ],
    ],
    [[{ start: 2, end: 9 }]],
  ])("throws on holes %j that overlap or leave the text", (holes) => {
    expect(() => lexShell({ text: "abcdef", holes })).toThrow(MigrationBugError);
  });
});

describe("nestedTokens", () => {
  it("reads the script inside a substitution on the same index", () => {
    const text = 'x=$(npx "a b" $(c)) y';
    const script = lexShell({ text });
    const substitution = wordsOf(script.tokens)[0]?.parts[1];

    const tokens = substitution?.kind === "subst" ? nestedTokens(script, substitution) : [];

    expect(renderTokens(text, tokens)).toEqual([
      "literal[npx]",
      'double-quoted["a b"]{literal[a b]}',
      "subst[$(c)]",
    ]);
  });

  it("reads the words of an array list", () => {
    const text = 'A=(a "b)" c)';
    const script = lexShell({ text });
    const list = wordsOf(script.tokens)[0]?.parts[1];

    const tokens = list?.kind === "array-list" ? nestedTokens(script, list) : [];

    expect(renderTokens(text, tokens)).toEqual([
      "literal[a]",
      'double-quoted["b)"]{literal[b)]}',
      "literal[c]",
    ]);
  });
});

describe("backquoteScript", () => {
  const backquoteOf = (text: string): WordPart | undefined =>
    wordsOf(lexShell({ text }).tokens)[1]?.parts[0];

  it("takes the backslash off \\\\, \\` and \\$ and maps the script back to the file", () => {
    const text = "echo `npx \\`a\\` \\$b \\\\c \\d`";
    const part = backquoteOf(text);

    const script = part?.kind === "backquote" ? backquoteScript(text, part) : undefined;

    expect(script?.text).toBe("npx `a` $b \\c \\d");
    const at = script?.text.indexOf("$b") ?? -1;
    const span =
      script === undefined ? undefined : sourceSpan(script.map, { start: at, end: at + 2 });
    expect(span === undefined ? "" : text.slice(span.start, span.end)).toBe("$b");
  });

  it("keeps a backslash at the end of the body", () => {
    const text = "echo `a\\";
    const part = backquoteOf(text);

    const script = part?.kind === "backquote" ? backquoteScript(text, part) : undefined;

    expect(script?.text).toBe("a\\");
  });
});
