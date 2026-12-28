import { describe, expect, it } from "vitest";
import { hostLiterals } from "../../src/domain/host-string-literals.js";

/** The text, openness and closing of each literal of a line. */
const literalsOf = (line: string) =>
  hostLiterals(line).map(({ text, isOpen, isClosed }) => ({ text, isOpen, isClosed }));

describe("hostLiterals", () => {
  it("hostLiterals with escaped double quotes decodes them to quotes", () => {
    const line = 'execSync("bash gen.sh \\"-it\\"");';

    const found = literalsOf(line);

    expect(found).toEqual([{ text: 'bash gen.sh "-it"', isOpen: false, isClosed: true }]);
  });

  it("hostLiterals with an escaped single quote keeps the string going past it", () => {
    const found = literalsOf("run('echo \\'x\\'; bash gen.sh -it')");

    expect(found).toEqual([{ text: "echo 'x'; bash gen.sh -it", isOpen: false, isClosed: true }]);
  });

  it("hostLiterals with an escaped backslash decodes it to one backslash", () => {
    const found = literalsOf('"a\\\\b"');

    expect(found).toEqual([{ text: "a\\b", isOpen: false, isClosed: true }]);
  });

  it.each([
    ["a hex escape", '"\\x2dit"', "x2dit"],
    ["a unicode escape", '"\\u002dit"', "u002dit"],
    ["a newline escape", '"a\\nb"', "anb"],
    ["an escaped dollar", '"\\$x"', "$x"],
  ])("hostLiterals with %s marks the literal open", (_name, line, text) => {
    const found = literalsOf(line);

    expect(found).toEqual([{ text, isOpen: true, isClosed: true }]);
  });

  it("hostLiterals with a Ruby interpolation marks the literal open", () => {
    const found = literalsOf('system("bash gen.sh #{flags}")');

    expect(found[0]?.isOpen).toBe(true);
  });

  it("hostLiterals with a tripled quote reads to the same three quotes", () => {
    const found = literalsOf("run('''bash gen.sh 'x' -it''')");

    expect(found).toEqual([{ text: "bash gen.sh 'x' -it", isOpen: false, isClosed: true }]);
  });

  it("hostLiterals with an unclosed quote reads to the line's end", () => {
    const found = literalsOf('run("bash gen.sh -it');

    expect(found).toEqual([{ text: "bash gen.sh -it", isOpen: false, isClosed: false }]);
  });

  it("hostLiterals with a backslash at the line's end marks the literal open", () => {
    const found = literalsOf('"a\\');

    expect(found).toEqual([{ text: "a", isOpen: true, isClosed: false }]);
  });

  it("hostLiterals reads each literal of a line from left to right", () => {
    const found = literalsOf(`f("a", 'b')`).map(({ text }) => text);

    expect(found).toEqual(["a", "b"]);
  });

  it("hostLiterals skips a quote escaped outside any literal", () => {
    const found = literalsOf('a \\" "b"').map(({ text }) => text);

    expect(found).toEqual(["b"]);
  });

  it("hostLiterals gives the line offset of each decoded character and of the end", () => {
    const [literal] = hostLiterals('x("a\\"b")');

    expect(literal?.offsets).toEqual([3, 5, 6, 7]);
    expect(literal?.start).toBe(2);
    expect(literal?.end).toBe(8);
  });
});
