import { describe, expect, it } from "vitest";
import { commandItemIndex } from "../../src/domain/command-array-shapes.js";
import { headerNames } from "../../src/domain/make-header-names.js";
import { referencedNames } from "../../src/domain/make-referenced-names.js";
import {
  type EnvBlocks,
  environmentFileWrite,
  teeEnvFile,
} from "../../src/domain/shell-invocations/env-file-writes.js";
import { actionNames } from "../../src/domain/shell-invocations/find-predicates.js";
import { lexShell } from "../../src/domain/shell-lexer/shell-lexer.js";
import { parseShell } from "../../src/domain/shell-parser/shell-parser.js";
import type { ShellCommand } from "../../src/domain/shell-word-parts.js";
import { readToml } from "../../src/domain/toml-reader.js";
import { tomlStringAt } from "../../src/domain/toml-strings.js";

/** The readers the twenty-fifth review added (ADR-048, twenty-seventh review). */

/** Words of a command as the shell reads them, each written as it is. */
const wordsOf = (...written: readonly string[]): ShellCommand =>
  written.map((raw) => ({
    raw,
    value: raw.replace(/^["']|["']$/g, ""),
  })) as unknown as ShellCommand;

const sorted = (names: Iterable<string>): string[] => [...names].sort();

describe("referencedNames", () => {
  it.each([
    ["$(N)", ["N"]],
    [`\${N}`, ["N"]],
    ["$N", ["N"]],
    ["$(N:%=%)", ["N"]],
    ["$(patsubst %,%,$(N))", ["N"]],
    ["$(call TPL,a)", ["TPL"]],
    ["$(value TPL)", ["TPL"]],
    ["$$(N)", []],
  ])("referencedNames reads %s", (text, names) => {
    expect(sorted(referencedNames(text).names)).toEqual(names);
  });

  it("referencedNames reads $$(N) as a reference after a second expansion", () => {
    expect(sorted(referencedNames("$$(N)", true).names)).toEqual(["N"]);
  });

  it("referencedNames marks a computed name", () => {
    expect(referencedNames("$($(X))").isComputed).toBe(true);
  });

  it("referencedNames keeps the body of an eval apart", () => {
    expect(referencedNames("$(eval gen: $(N))").evaluated).toEqual(["gen: $(N)"]);
  });
});

describe("headerNames", () => {
  it.each([
    ["an indirect value", "N = a\nM = $(N)\ngen: $(M)\n", ["M", "N"]],
    ["a substitution reference", "N = a\ngen: $(N:%=%)\n", ["N"]],
    ["an eval of a rule", "N = a\n$(eval gen: $(N))\n", ["N"]],
    ["a template eval calls", "define T\n$(1): $$(N)\nendef\n$(eval $(call T,x))\n", ["1", "N"]],
  ])("headerNames reads %s", (_, text, names) => {
    expect(sorted(headerNames(text).names)).toEqual(names);
  });

  it("headerNames reads no target in an assignment or a recipe that eval reads", () => {
    const text = "define T\nG := npx openapi-typescript\nt:\n\t$(V) $$(W)\nendef\n$(eval $(T))\n";

    expect(sorted(headerNames(text).names)).toEqual([]);
  });

  it("headerNames names a template that writes the generator in a header", () => {
    const text = "define T\ngen: openapi-typescript\nendef\n$(eval $(T))\n";

    expect(headerNames(text).names.has("T")).toBe(true);
  });

  it("headerNames reads a computed name as any variable", () => {
    expect(headerNames("X = N\nN = a\ngen: $($(X))\n").isAny).toBe(true);
  });

  it("headerNames keeps a value that names the generator and its users", () => {
    const text = "N = openapi-typescript\nM = $(N) x\ngen: $(N)\n\t$(M) a.yaml -it\n";

    expect(sorted(headerNames(text).kept)).toEqual(["M", "N"]);
  });

  it.each([
    [
      "a line with an automatic variable",
      "N = openapi-typescript\ngen: $(N)\n\t$(G) $< $(F)\n",
      ["F", "G", "N"],
    ],
    [
      "a line that runs a kept value",
      "N = openapi-typescript\ngen: $(N)\nb:\n\t$(N) $(F)\n",
      ["F", "N"],
    ],
    [
      "the users of a frozen value",
      "N = openapi-typescript\nF = -it\nH = $(F)\ngen: $(N)\n\t$(N) $(F)\n",
      ["F", "H", "N"],
    ],
    ["no line of another rule", "N = openapi-typescript\ngen: $(N)\nb: a\n\t$(G) $< $(F)\n", ["N"]],
  ])("headerNames freezes the names of %s", (_, text, names) => {
    expect(sorted(headerNames(text).frozen)).toEqual(names);
  });
});

describe("actionNames", () => {
  const EXEC = new Set(["-exec"]);

  it.each([
    [["-name", "a"], ["a"]],
    [["-name", "a", "-o", "-name", "b"], ["b"]],
    [
      ["(", "-name", "a", "-o", "-name", "b", ")"],
      ["a", "b"],
    ],
    [["-type", "f", "-name", "a"], ["a"]],
    [["-not", "-name", "a"], undefined],
    [["!", "-name", "a"], undefined],
    [["!", "(", "-type", "f", "-name", "a", ")"], undefined],
    [["-iname", "a"], undefined],
    [["-path", "a"], undefined],
    [["-name", "$X"], undefined],
    [["-type", "f"], undefined],
  ])("actionNames reads %j", (written, expected) => {
    const words = wordsOf(...written, "-exec", "sh", "{}", ";");

    expect(actionNames(words, EXEC)).toEqual([expected]);
  });

  it("actionNames reads no test in an action's own words", () => {
    const words = wordsOf("-name", "a", "-exec", "sh", "-name", "{}", "+", "-exec", "x", ";");

    expect(actionNames(words, EXEC)).toEqual([["a"], ["a"]]);
  });

  it("actionNames gives an action in the middle the names before it", () => {
    const words = wordsOf("-name", "a", "-exec", "sh", "{}", ";", "-o", "-name", "b", "-print");

    expect(actionNames(words, EXEC)).toEqual([["a"]]);
  });
});

describe("tomlStringAt", () => {
  it.each([
    ['"a\\u0065b"', "aeb"],
    ['"a\\U00000065b"', "aeb"],
    ['"a\\x65b"', "aeb"],
    ['"a\\"b"', 'a"b'],
    ["'a\\u0065'", "a\\u0065"],
    ['"""\na\\\n   b"""', "ab"],
    ['""""a"""""', '"a""'],
    ["'''\na'''", "a"],
  ])("tomlStringAt reads %s", (text, value) => {
    expect(tomlStringAt(text, 0)?.value).toBe(value);
  });

  it.each([['"a'], ['"a\\q"'], ["'a\nb'"], ['"""a']])("tomlStringAt rejects %j", (text) => {
    expect(tomlStringAt(text, 0)).toBeUndefined();
  });
});

describe("readToml", () => {
  const values = (text: string): string[][] =>
    readToml(text).lists.map((items) => items.map(({ value }) => value));

  it.each([
    ['gen = ["npx", "openapi-typescript"]', [["npx", "openapi-typescript"]]],
    ["[t]\ngen = [\"\"\"a\"\"\", '''b''']", [["a", "b"]]],
    ['jobs = [["a"], 1]', [["a"], ["", ""]]],
    ['g = { c = ["a", "#x"] } # ["no"]', [["a", "#x"]]],
    ['["a]"]\ng = ["b"]\n[[x]]\nh = ["c"]', [["b"], ["c"]]],
  ])("readToml gives the lists of %j", (text, expected) => {
    expect(values(text)).toEqual(expected);
  });

  it("readToml gives every string, keys too, decoded", () => {
    const found = readToml('"k\\u0065y" = "openapi-typ\\u0065script"').strings;

    expect(found.map(({ value }) => value)).toEqual(["key", "openapi-typescript"]);
  });
});

describe("environmentFileWrite", () => {
  /** The kinds of the writes of `lines` to one file, in order. */
  const kinds = (...lines: readonly ShellCommand[]) => {
    const blocks: EnvBlocks = new Map();
    return lines.map((line) => environmentFileWrite(line, "$GITHUB_ENV", blocks).kind);
  };

  it("environmentFileWrite ends a block at a line of the delimiter's variable", () => {
    const found = kinds(
      wordsOf("echo", '"C<<$D"'),
      wordsOf("echo", '"npx openapi-typescript"'),
      wordsOf("echo", '"$D"'),
      wordsOf("echo", '"E=1"'),
    );

    expect(found).toEqual(["block", "set", "block", "set"]);
  });

  it("environmentFileWrite reads every write after a delimiter it cannot read as unread", () => {
    const found = kinds(wordsOf("echo", '"C<<$(date)"'), wordsOf("echo", '"E=1"'));

    expect(found).toEqual(["unread", "unread"]);
  });

  it.each([
    [["echo", "C=npx", "openapi-typescript"]],
    [["echo", "-e", '"C=npx openapi-typescript"']],
    [["printf", "'%s=%s\\n'", "C", '"npx openapi-typescript"']],
    [["cat"]],
  ])("environmentFileWrite reads %j as unread", (written) => {
    expect(kinds(wordsOf(...written))).toEqual(["unread"]);
  });
});

describe("teeEnvFile", () => {
  const command = (text: string) => {
    const [pipeline] = parseShell(text, lexShell({ text }).tokens).body[0]?.pipelines ?? [];
    const found = pipeline?.commands[0];
    return found?.kind === "simple" ? found : undefined;
  };

  it.each([
    ['tee -a "$GITHUB_ENV"', '"$GITHUB_ENV"'],
    ['sudo tee -a "$GITHUB_ENV"', '"$GITHUB_ENV"'],
    ['sudo -E tee "$GITHUB_OUTPUT"', '"$GITHUB_OUTPUT"'],
    ['cat "$GITHUB_ENV"', undefined],
  ])("teeEnvFile reads %s", (text, file) => {
    expect(teeEnvFile(text, command(text))).toBe(file);
  });
});

describe("commandItemIndex", () => {
  it.each([
    [["npx", "openapi-typescript", "a.yaml"], 1],
    [["openapi-typescript", "a.yaml", "-it"], 0],
    [["openapi-typescript", "openapi-fetch"], -1],
    [["node", "node_modules/.bin/openapi-typescript"], 1],
  ])("commandItemIndex reads %j", (values, index) => {
    expect(commandItemIndex(values)).toBe(index);
  });
});
