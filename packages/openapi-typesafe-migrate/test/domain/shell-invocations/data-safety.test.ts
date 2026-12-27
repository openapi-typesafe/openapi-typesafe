import { describe, expect, it } from "vitest";
import {
  EVERY_FILE,
  fileCopy,
  runFileKeys,
} from "../../../src/domain/shell-invocations/data-destinations.js";
import {
  emptyUses,
  unsafeKeys,
  unsafeVariables,
} from "../../../src/domain/shell-invocations/data-safety.js";
import {
  nameOccurrences,
  pathOccurrences,
  plainParts,
  sortedSpans,
} from "../../../src/domain/shell-invocations/name-places.js";
import { isSafeProgram } from "../../../src/domain/shell-invocations/safe-programs.js";
import { bridgedWord, sourceScript } from "../../../src/domain/shell-invocations/script-text.js";
import { lexShell } from "../../../src/domain/shell-lexer/shell-lexer.js";
import type { SimpleCommand } from "../../../src/domain/shell-parser/shell-ast.js";
import { parseShell } from "../../../src/domain/shell-parser/shell-parser.js";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For } from "../../support/bash-oracle.js";
import { secondShellRunsGenerator } from "../../support/second-shell-oracle.js";

/**
 * The proof that data never runs (ADR-048, round 9 of step 2): the places that name a variable,
 * file or function, the uses the tool models as safe, and the exact sinks of files.
 */

/** The first simple command of a text, with its words as the role tables read them. */
function firstCommand(text: string) {
  const { tokens } = lexShell({ text });
  const { body } = parseShell(text, tokens, { end: text.length, hasNestedError: () => false });
  const command = body[0]?.pipelines[0]?.commands[0] as SimpleCommand;
  const script = sourceScript(text);
  return { words: command.words.map((word) => bridgedWord(script, word)), command };
}

/** The keys of the files that the first command of a text runs as a script. */
function runKeysOf(text: string): string[] {
  const { words, command } = firstCommand(text);
  return runFileKeys(words, command.redirects, text);
}

/** How many renames and steps the tool gives a shell script. */
function findings(text: string): number {
  const found = scriptFindings(text, String);
  return found.edits.length + found.manualSteps.length;
}

const VALUE = "x='npx openapi-typescript$V a.yaml'";
const WRITE = "echo npx 'openapi-typescript$V' a.yaml > g.sh";

describe("the places that name data", () => {
  it("finds a name wherever no letter, digit or underscore touches it", () => {
    const places = nameOccurrences(`$x x1 _x \${x} x-1 a.x 1x`, new Set(["x"]));
    expect(places.get("x")).toEqual([1, 11, 14, 20]);
  });

  it("finds nothing for no names", () => {
    expect(nameOccurrences("x", new Set()).size).toBe(0);
  });

  it("finds a file by the last segment of each path, between quotes, operators and =", () => {
    const places = pathOccurrences("sh d/g.sh;F=g.sh 'g.sh' xg.sh g.sh.bak", new Set(["g.sh"]));
    expect(places.get("g.sh")).toEqual([5, 12, 18]);
  });

  it("finds nothing for no files", () => {
    expect(pathOccurrences("g.sh", new Set()).size).toBe(0);
  });

  it("says whether merged spans hold a place, their ends left out", () => {
    const spans = sortedSpans([
      { start: 6, end: 8 },
      { start: 2, end: 4 },
      { start: 0, end: 2 },
      { start: 1, end: 3 },
      { start: 10, end: 15 },
      { start: 11, end: 12 },
    ]);
    const held = Array.from({ length: 16 }, (_, place) => place).filter(spans.holds);
    expect(held).toEqual([0, 1, 2, 3, 6, 7, 10, 11, 12, 13, 14]);
    expect(sortedSpans([]).holds(0)).toBe(false);
  });
});

describe("the files a command runs as a script", () => {
  it.for([
    ["sh g.sh", ["file:g.sh"]],
    ["bash -o pipefail g.sh", ["file:g.sh"]],
    ["bash +O extglob -e g.sh x", ["file:g.sh"]],
    ["bash -- g.sh", ["file:g.sh"]],
    ["bash --", []],
    ["bash -- -g.sh", ["file:-g.sh"]],
    ["bash < g.sh > out", ["file:g.sh"]],
    ["/bin/sh g.sh", ["file:g.sh"]],
    ["bash -o", []],
    ["bash < g.sh", ["file:g.sh"]],
    ["bash < f.sh < g.sh", ["file:g.sh"]],
    ["sh /dev/stdin < g.sh", ["file:g.sh"]],
    ["sh /dev/stdin", []],
    ["sh -c g.sh", []],
    ["sh -c x < g.sh", []],
    ["source ./g.sh", ["file:g.sh"]],
    ["./g.sh", ["file:g.sh"]],
    ["cat < g.sh", []],
    ["> g.sh", []],
    ["sh g*.sh", [EVERY_FILE]],
    // git runs every file of the folder it is told holds its hooks.
    ["git config core.hooksPath ./hooks//", ["file:hooks/*"]],
    ["git -c core.hookspath=.husky commit", ["file:.husky/*"]],
    ['git config core.hooksPath "$D"', [EVERY_FILE]],
    ["git config core.hooksPath", []],
    ["git log core.hooksPath.txt", []],
    ['sh "$f"', [EVERY_FILE]],
    ["source ~/g.sh", [EVERY_FILE]],
    ['bash < "$f"', [EVERY_FILE]],
    ['"$d"/g.sh', [EVERY_FILE]],
    ["xargs sh", [EVERY_FILE]],
    ["xargs -n1 sh g.sh", ["file:g.sh"]],
    ["xargs -n1 sh < g.sh", [EVERY_FILE]],
    ["find . -exec sh {} \\;", [EVERY_FILE]],
    ["find . -execdir sh g.sh \\; -ok sh {} \\;", ["file:g.sh", EVERY_FILE]],
    ["find . -exec sh -c x \\;", []],
    ["find . -name g.sh", []],
    ["/usr/bin/find . -exec ./g.sh \\;", ["file:g.sh"]],
  ] as const)("finds that %j runs %j", ([text, keys]) => {
    expect(runKeysOf(text)).toEqual(keys);
  });

  it.for([
    ["cp g.sh h.sh", { from: "g.sh", to: "h.sh" }],
    ["mv g.sh h.sh", { from: "g.sh", to: "h.sh" }],
    ["cp -r g.sh h.sh", undefined],
    ["cp g.sh h.sh d", undefined],
    ["cp g.sh", undefined],
    ["cp -f g.sh", undefined],
  ] as const)("reads %j as a copy of %j", ([text, copy]) => {
    expect(fileCopy(firstCommand(text).words)).toEqual(copy);
  });
});

describe("the plain parts of a word", () => {
  it.for([
    ['"a$(b)c"', ['"a', 'c"']],
    ["a`b`c", ["a", "c"]],
    ["'$(b)'", ["'$(b)'"]],
    ["a'$(b)", ["a'$(b)"]],
    ['"it\'s $(b)"', ["\"it's ", '"']],
    ["\\$(b)", ["\\$(b)"]],
    ['"\\"$(b)"', ['"\\"', '"']],
    ["$(a)$(b)", ["", "", ""]],
    // A process substitution is a command, not a file name; in double quotes it is plain text.
    [">(sh)", ["", ""]],
    ["a<(b)c", ["a", "c"]],
    ['"<(b)"', ['"<(b)"']],
    // An unclosed one runs to the end of the word, as an unclosed `$(` does.
    ["<(b", ["", ""]],
    // Arithmetic evaluates the variables named in it as expressions, so it is never plain.
    ["a$((x))b", ["a", "b"]],
    ['"$((x + (1)))"', ['"', '"']],
    ["a$[x[1]]b", ["a", "b"]],
    ["$[x", ["", ""]],
    ["$((x", ["", ""]],
    ["'$((x))'", ["'$((x))'"]],
    // Old arithmetic is text in single quotes and after a backslash, as any `$` is.
    ["'$[x]'", ["'$[x]'"]],
    ["$'$[x]'", ["$'$[x]'"]],
    ["\\$[x]", ["\\$[x]"]],
  ] as const)("finds that %j has the plain parts %j", ([raw, parts]) => {
    const word = { start: 10, end: 10 + raw.length, value: raw, raw };
    const spans = plainParts(word);
    expect(spans.map((span) => raw.slice(span.start - 10, span.end - 10))).toEqual(parts);
  });

  // A subscript, an indirect or prompt expansion, and the offset and length of a substring of
  // a parameter expansion are evaluated too; `%{` stands for `${`.
  it.for([
    ["a%{b[x]}c", ["a", "c"]],
    ['"%{b[$x]}"', ['"', '"']],
    ["%{b[@]}%{b[*]}", ["%{b[@]}%{b[*]}"]],
    ["%{x:0:x}", ["%{x:", "}"]],
    ["%{x: -1}%{x:0:20}", ["%{x: -1}%{x:0:20}"]],
    ["%{@:x}", ["%{@:", "}"]],
    ["%{b[@]:x}", ["%{b[@]:", "}"]],
    ["%{!b[x]}", ["", ""]],
    ["%{!x}a", ["", "a"]],
    ["%{x@P}", ["", ""]],
    ["%{!x@}%{!b[@]}%{!}", ["%{!x@}%{!b[@]}%{!}"]],
    ["%{x:1", ["%{x:1"]],
    ["%{x:y", ["%{x:", ""]],
    ["%{x:-y}%{x:=y}%{x:+y}%{x:?y}", ["%{x:-y}%{x:=y}%{x:+y}%{x:?y}"]],
    ["%{#x}%{x}", ["%{#x}%{x}"]],
    ["%{b[x", ["", ""]],
  ] as const)("finds that %j has the plain parts %j", ([written, parts]) => {
    const raw = written.replaceAll("%{", "$" + "{");
    const spans = plainParts({ start: 0, end: raw.length, value: raw, raw });
    const expected = parts.map((part) => part.replaceAll("%{", "$" + "{"));
    expect(spans.map((span) => raw.slice(span.start, span.end))).toEqual(expected);
  });

  it("finds none in a word read from other text than the Source", () => {
    expect(plainParts({ start: 0, end: 1, value: "a", raw: "a", written: [4] })).toEqual([]);
  });
});

describe("the programs that run none of their arguments", () => {
  it.for([
    ["git add g.sh", true],
    ["git log -1", true],
    ["git -c core.pager=x log", false],
    ["git config alias.g x", false],
    ["git", false],
    ["test -n x", true],
    ["[ -v x ]", false],
    ["rm -f x", true],
    ["gh alias set g x", false],
    ["mail -s x y", false],
    ["make", false],
  ] as const)("finds that %j is safe: %j", ([text, isSafe]) => {
    expect(isSafeProgram(firstCommand(text).words, 0)).toBe(isSafe);
  });

  it("finds no program past the words safe", () => {
    expect(isSafeProgram(firstCommand("rm").words, 1)).toBe(false);
  });
});

describe("data that a Source the tool does not have holds", () => {
  it("proves no key and no variable safe", () => {
    expect(unsafeKeys(undefined, ["file:g.sh"], emptyUses())).toEqual(["file:g.sh"]);
    const uses = { source: undefined, names: new Set(["x"]), uses: emptyUses() };
    expect([...unsafeVariables({ ...uses, isKeyLive: () => false })]).toEqual(["x"]);
  });
});

/** Data whose holders some use may run: a step. */
const STEP = [
  `${VALUE}; eval "$(echo "$x")"\n`,
  `${VALUE}; { echo "$x"; } | sh\n`,
  `${VALUE}; printf -v y '%s' "$x"; eval "$y"\n`,
  `${VALUE}; echo "$x" > g.sh; sh g.sh\n`,
  `${VALUE}; y=$x; trap "$y" EXIT\n`,
  `${VALUE}; y=$x; z=$y; f "$z"\n`,
  `${VALUE}; echo "$x-1" | sh\n`,
  `${VALUE}; git log "\${y:=$x}"; eval "$y"\n`,
  `${VALUE}; echo "$x" | while read -r l; do echo "$l"; done\n`,
  `${WRITE}; cp g.sh h.sh; cat h.sh | sh\n`,
  `${WRITE}; cp -r g.sh h.sh\n`,
  `${WRITE}; echo g.sh | xargs sh\n`,
  `${VALUE}; { echo "$x"; } > g.sh; sh g.sh\n`,
  `${VALUE}; eval 'git log "$x"'\n`,
  `${VALUE}; git config a.b="$x"\n`,
  `declare -A m=([gen]+='npx openapi-typescript$V a.yaml'); eval "\${m[gen]}"\n`,
  `declare -A m=([gen]=openapi-typescript$V); eval "\${m[gen]} a.yaml"\n`,
  // The first shell expands an array's list as it assigns it: its items are read as written.
  "A=(npx openapi-typescript$V a.yaml -it)\n",
  `A=(npx openapi-typescript$V a.yaml -it); echo "\${A[@]}"\n`,
];

/** Data whose every holder is used only in ways that run nothing: no step. */
const QUIET = [
  `${VALUE}; echo "$x" > g.sh; git add g.sh\n`,
  `${VALUE}; y=$x; echo "$y"\n`,
  `${VALUE}; echo "$x" | logger\n`,
  `${VALUE}; [ -n "$x" ] && echo ok\n`,
  `${VALUE}; echo "$x" > /dev/null\n`,
  `${WRITE}; cp g.sh h.sh\n`,
  `${WRITE}; echo "wrote g.sh"\n`,
  `f() { echo npx 'openapi-typescript$V' a.yaml; }; f > /dev/null; git log -1 f\n`,
];

describe("scriptFindings on the uses of data", () => {
  it.for(STEP)("decides %j once", (text) => {
    expect(findings(text)).toBe(1);
  });

  it.for(QUIET)("decides nothing for %j, where bash runs no generator", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(false);
    expect(findings(text)).toBe(0);
  });
});
