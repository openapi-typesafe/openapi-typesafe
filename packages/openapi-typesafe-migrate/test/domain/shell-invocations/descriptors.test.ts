import { describe, expect, it } from "vitest";
import {
  type Destination,
  fileKey,
  isImplicitlyRead,
  NONE,
  OUTPUT,
  RUN,
} from "../../../src/domain/shell-invocations/data-destinations.js";
import {
  type Descriptors,
  eitherOf,
  redirected,
} from "../../../src/domain/shell-invocations/descriptors.js";
import { lexShell } from "../../../src/domain/shell-lexer/shell-lexer.js";
import type { SimpleCommand } from "../../../src/domain/shell-parser/shell-ast.js";
import { parseShell } from "../../../src/domain/shell-parser/shell-parser.js";

/**
 * The descriptor table of ADR-048, round 11 of step 2: where a command's output and error go
 * after its redirections, applied in bash's order, and where output goes that may go to either
 * of two places.
 */

const PIPE: Destination = { kind: "shell" };
const START: Descriptors = { out: PIPE, err: NONE };
const file = (name: string): Destination => ({ kind: "key", key: fileKey(name) });

/** Where the output and the error of the first command of a text go, from START. */
function tableOf(text: string): Descriptors {
  const { tokens } = lexShell({ text });
  const { body } = parseShell(text, tokens, { end: text.length, hasNestedError: () => false });
  const command = body[0]?.pipelines[0]?.commands[0] as SimpleCommand;
  return redirected(text, command.redirects, START);
}

describe("the descriptors after a command's redirections", () => {
  it.for([
    ["a", START],
    ["a >&2", { out: NONE, err: NONE }],
    ["a 2>&1", { out: PIPE, err: PIPE }],
    ["a 2>&1 >/dev/null", { out: NONE, err: PIPE }],
    ["a >/dev/null 2>&1", { out: NONE, err: NONE }],
    ["a 1>&2", { out: NONE, err: NONE }],
    ["a &> g.sh", { out: file("g.sh"), err: file("g.sh") }],
    ["a &>> /dev/null", { out: NONE, err: NONE }],
    ["a 2> /dev/stdout", { out: PIPE, err: PIPE }],
    ["a > /dev/stderr", { out: NONE, err: NONE }],
    ["a > /dev/fd/2 2> g.sh", { out: NONE, err: file("g.sh") }],
    ["a >&3", { out: RUN, err: NONE }],
    ["a >&-", { out: NONE, err: NONE }],
    ["a > >(sh)", { out: RUN, err: NONE }],
    ["a 3> g.sh < in.txt", START],
    ["a 2 > g.sh", { out: file("g.sh"), err: NONE }],
    ["a 1<> g.sh", { out: file("g.sh"), err: NONE }],
    ["a <> g.sh", START],
    ["a <> g.sh >&0", { out: RUN, err: NONE }],
    ["a {fd}>/dev/null", START],
    ["a {fd}>/dev/null >&$fd", { out: RUN, err: NONE }],
    ["a > /dev/fd/3", { out: RUN, err: NONE }],
    ["a > /proc/self/fd/1 2> /proc/self/fd/9", { out: PIPE, err: RUN }],
    ["a > /dev/stdin", { out: RUN, err: NONE }],
  ] as const)("sends the output and the error of %j to %j", ([text, table]) => {
    expect(tableOf(text)).toEqual(table);
  });
});

describe("where output goes that may go to either place", () => {
  it.for([
    [NONE, OUTPUT, OUTPUT],
    [OUTPUT, NONE, OUTPUT],
    [NONE, file("g.sh"), file("g.sh")],
    [file("g.sh"), file("g.sh"), file("g.sh")],
    [file("g.sh"), file("h.sh"), RUN],
    [PIPE, PIPE, PIPE],
    [PIPE, NONE, RUN],
    [OUTPUT, RUN, RUN],
  ] as const)("sends output to %j or %j to %j", ([left, right, either]) => {
    expect(eitherOf(left, right)).toEqual(either);
  });
});

describe("the files that a program reads on its own", () => {
  it.for([
    [".git/hooks/pre-commit", true],
    ["r/.git/config", true],
    ["~/.gitconfig", true],
    [".gitattributes", true],
    ["/home/u/.bashrc", true],
    [".npmrc", true],
    [".envrc", true],
    ["notes/.git.txt", false],
    ["gitconfig.md", false],
    ["Makefile", true],
    ["sub/GNUmakefile", true],
    ["package.json", true],
    ["Taskfile.yml", true],
    [".husky/pre-commit", true],
    [".zshenv", true],
    ["Makefile.md", false],
    ["husky/pre-commit", false],
    ["Dockerfile", true],
    ["d/Containerfile", true],
    ["Procfile", true],
    [".pre-commit-config.yaml", true],
    [".lefthook.yml", true],
    ["compose.yaml", true],
    ["docker-compose.yaml", true],
    [".ssh/config", true],
    ["ssh/config", false],
    ["Dockerfile.md", false],
  ] as const)("finds that %j is read on its own: %j", ([name, isRead]) => {
    expect(isImplicitlyRead(fileKey(name))).toBe(isRead);
  });
});
