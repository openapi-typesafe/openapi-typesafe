import { describe, expect, it } from "vitest";
import { lexShell, nestedTokens } from "../../../src/domain/shell-lexer/shell-lexer.js";
import { MAX_PARSE_DEPTH } from "../../../src/domain/shell-parser/parser-state.js";
import type {
  Command,
  CommandList,
  ShellScript,
} from "../../../src/domain/shell-parser/shell-ast.js";
import { parseShell } from "../../../src/domain/shell-parser/shell-parser.js";

/** The parser of ADR-048 step 2, by the shape of what it reads. */

const parse = (text: string): ShellScript => parseShell(text, lexShell({ text }).tokens);

/** A command as a short string: its kind and, for a simple one, its words. */
function shapeOf(text: string, command: Command): string {
  switch (command.kind) {
    case "simple":
      return command.words.map((word) => text.slice(word.span.start, word.span.end)).join(" ");
    case "unread":
      return `unread(${command.reason}) ${JSON.stringify(text.slice(command.span.start, command.span.end))}`;
    case "function":
      return `function ${text.slice(command.name.span.start, command.name.span.end)} { ${shapeOf(text, command.body)} }`;
    case "for":
      return command.keyword;
    case "coproc": {
      const name = command.name && text.slice(command.name.span.start, command.name.span.end);
      return `coproc ${name ?? "-"} { ${shapeOf(text, command.body)} }`;
    }
    default:
      return `${command.kind}`;
  }
}

/** The commands of a list, in order, compound ones followed by the commands inside them. */
function shapes(text: string, list: CommandList): string[] {
  return list.flatMap((andOr) =>
    andOr.pipelines.flatMap((pipeline) =>
      pipeline.commands.flatMap((command) => [shapeOf(text, command), ...inner(text, command)]),
    ),
  );
}

function inner(text: string, command: Command): string[] {
  switch (command.kind) {
    case "subshell":
    case "group":
      return shapes(text, command.body);
    case "if":
      return [
        ...command.branches.flatMap((branch) => [
          ...shapes(text, branch.condition),
          ...shapes(text, branch.body),
        ]),
        ...shapes(text, command.otherwise ?? []),
      ];
    case "loop":
      return [...shapes(text, command.condition), ...shapes(text, command.body)];
    case "for":
      return shapes(text, command.body);
    case "case":
      return command.clauses.flatMap((clause) => shapes(text, clause.body));
    case "function":
      return inner(text, command.body);
    default:
      return [];
  }
}

const shapesOf = (text: string): string[] => shapes(text, parse(text).body);

describe("parseShell", () => {
  it.for([
    ["a; b && c || d | e &", ["a", "b", "c", "d", "e"]],
    ["(a; b) > out", ["subshell", "a", "b"]],
    ["{ a; } 2>&1", ["group", "a"]],
    ["if a; then b; elif c; then d; else e; fi", ["if", "a", "b", "c", "d", "e"]],
    ["while a; do b; done", ["loop", "a", "b"]],
    ["until a\ndo\n  b\ndone", ["loop", "a", "b"]],
    ["for i in 1 2; do a $i; done", ["for", "a $i"]],
    ["for i\ndo a; done", ["for", "a"]],
    ["for ((i=0;i<2;i++)); do a; done", ["for", "a"]],
    ["case $x in a|b) c;; (d) e;& *) ;;& esac", ["case", "c", "e"]],
    ["case x\nin\nx) a\n;;\nesac", ["case", "a"]],
    ["f() { a; }", ["function f { group }", "a"]],
    ["function g { a; }", ["function g { group }", "a"]],
    ["function h() ( a )", ["function h { subshell }", "a"]],
    ["function h ( a )", ["function h { subshell }", "a"]],
    ["select x in a b; do c; done", ["select", "c"]],
    ["select x; do c; done", ["select", "c"]],
    ["time -p a | b", ["a", "b"]],
    ["time ! a", ["a"]],
    ["time", []],
    ["a | time b", ["a", "time b"]],
    ["coproc a b", ["coproc - { a b }"]],
    ["coproc n { a; }", ["coproc n { group }"]],
    ["coproc n ( a )", ["coproc n { subshell }"]],
    ["coproc a | b", ["coproc - { a }", "b"]],
    ["echo time coproc select", ["echo time coproc select"]],
    ["! a | b", ["a", "b"]],
    ["!", []],
    ["X=1 Y=2", ["X=1 Y=2"]],
    ["[[ $a =~ ^(x|y)$ ]] && b", ["[[ $a =~ ^ x y $ ]]", "b"]],
    ["[[ ( $a > b || -f c ) &&\n! d ]] 2>e; f", ["[[ $a b -f c ! d ]]", "f"]],
    ["[[ $a =~ k=(x|y) ]]; b", ["[[ $a =~ k=(x|y) ]]", "b"]],
    [">out", [""]],
  ] as const)("reads %j as its commands", ([text, expected]) => {
    expect(shapesOf(text)).toEqual(expected);
  });

  it.for([
    ["echo a; )", "echo a; )"],
    ["{ }", "{ }"],
    ["if true; then fi", "if true; then fi"],
    ["f() echo hi", "f() echo hi"],
    ["echo a &&", "echo a &&"],
    ["in", "in"],
    ["echo (x)", "echo (x)"],
    ["echo hi >", "echo hi >"],
    ["a;;", "a;;"],
    ["case x esac", "case x esac"],
    ["case x in (a b) c;; esac", "case x in (a b) c;; esac"],
    ["function", "function"],
    ["f(x)", "f(x)"],
    ["f(\n{ a; }", "f(\n{ a; }"],
    ["select", "select"],
    ["f() ( a", "f() ( a"],
    ["echo $((1\nnpx x", "echo $((1\nnpx x"],
  ])("gives the rest of %j from the line with the syntax error to Unread", ([text, unread]) => {
    expect(shapesOf(`ok\n${text}`)).toEqual(["ok", `unread(syntax) ${JSON.stringify(unread)}`]);
  });

  it.for([
    ["X=1 A=(a b) cmd", ["X=1 A=(a b) cmd"]],
    ["declare -a A=(a) B=(b)", ["declare -a A=(a) B=(b)"]],
    ["local A=(a\nb)", ["local A=(a\nb)"]],
    [">o A=(a) cmd", ["A=(a) cmd"]],
    [">o declare A=(a)", ["declare A=(a)"]],
  ] as const)("reads the array list of %j where bash takes one", ([text, expected]) => {
    expect(shapesOf(text)).toEqual(expected);
  });

  it.for([
    "echo A=(a)",
    '"declare" A=(a)',
    "X=1 >o A=(a)",
    "declare >o A=(a)",
    "for i in A=(a); do :; done",
    "case A=(a) in x) ;; esac",
    "function A=(a) { :; }",
  ])("stops at the array list of %j, which bash rejects", (text) => {
    expect(shapesOf(`ok\n${text}`)).toEqual(["ok", `unread(syntax) ${JSON.stringify(text)}`]);
  });

  it("runs the lines before a syntax error, as bash does", () => {
    expect(shapesOf("a\nb; c\nd )\ne")).toEqual(["a", "b", "c", 'unread(syntax) "d )\\ne"']);
  });

  it("gives a here-document its body, and the next one the body after it", () => {
    const text = "cat <<-'E' <<F | sh\n\tx\n\tE\ny\nF\nafter";
    const [first] = parse(text).body;
    const command = first?.pipelines[0]?.commands[0];
    const bodies =
      command?.kind === "simple"
        ? command.redirects.map((redirect) => {
            const body = redirect.heredoc?.body;
            return body && [text.slice(body.start, body.end), redirect.heredoc?.isQuoted];
          })
        : [];

    expect(bodies).toEqual([
      ["\tx\n", true],
      ["y\n", false],
    ]);
    expect(shapesOf(text)).toEqual(["cat", "sh", "after"]);
  });

  it("spans a simple command from its first word to its last", () => {
    const text = "x; >o a  b ;y";
    const command = parse(text).body[1]?.pipelines[0]?.commands[0];

    expect(command && text.slice(command.span.start, command.span.end)).toBe(">o a  b");
  });

  it("tells a here-document that strips tabs from one that does not", () => {
    const text = "cat <<-A <<B\nA\nB\n";
    const command = parse(text).body[0]?.pipelines[0]?.commands[0];
    const strips =
      command?.kind === "simple" ? command.redirects.map((r) => r.heredoc?.stripsTabs) : [];

    expect(strips).toEqual([true, false]);
  });

  it("gives a here-document that the text ends before no body", () => {
    const text = "cat <<E";
    const command = parse(text).body[0]?.pipelines[0]?.commands[0];

    expect(command?.kind === "simple" && command.redirects[0]?.heredoc?.body).toBeUndefined();
  });

  // The limit is written out, so a change of MAX_PARSE_DEPTH breaks this test.
  it.for([
    [100, "a"],
    [101, "unread(depth)"],
  ] as const)("reads %i nested subshells up to the limit and no deeper", ([depth, last]) => {
    const text = `${"( ".repeat(depth)}a${" )".repeat(depth)}`;

    expect([MAX_PARSE_DEPTH, shapesOf(text).at(-1)?.split(" ")[0]]).toEqual([100, last]);
  });

  it("ends the Unread of a substitution's script at the end of its body", () => {
    const text = "echo $(a; ;) b";
    const lexed = lexShell({ text });
    const word = lexed.tokens[1];
    const part = word?.kind === "word" ? word.parts[0] : undefined;
    const body = part?.kind === "subst" ? part.body : { start: 0, end: 0 };
    const tokens = part?.kind === "subst" ? nestedTokens(lexed, part) : [];

    expect(shapes(text, parseShell(text, tokens, { end: body.end }).body)).toEqual([
      'unread(syntax) "a; ;"',
    ]);
  });
});
