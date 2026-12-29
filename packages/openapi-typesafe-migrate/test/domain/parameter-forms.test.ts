import { describe, expect, it } from "vitest";
import {
  makeArgumentOf,
  parameterFormOf,
  readsPositional,
} from "../../src/domain/shell-lexer/parameter-forms.js";

describe("parameterFormOf", () => {
  it.each([
    ["$1", { kind: "positional", slot: { kind: "at", position: 1 }, isAll: false }],
    [`\${12}`, { kind: "positional", slot: { kind: "at", position: 12 }, isAll: false }],
    ["$@", { kind: "positional", slot: { kind: "from", position: 1 }, isAll: true }],
    ["$*", { kind: "positional", slot: { kind: "from", position: 1 }, isAll: true }],
    [`\${@}`, { kind: "positional", slot: { kind: "from", position: 1 }, isAll: true }],
    [`\${@:2}`, { kind: "positional", slot: { kind: "from", position: 2 }, isAll: true }],
    [`\${@:3:1}`, { kind: "positional", slot: { kind: "at", position: 3 }, isAll: true }],
  ])("parameterFormOf reads %s as exact positional words", (written, form) => {
    expect(parameterFormOf(written)).toEqual(form);
  });

  it.each([
    [`\${1+"$@"}`, { slot: { kind: "from", position: 1 }, isQuoted: true }],
    [`\${1:+$@}`, { slot: { kind: "from", position: 1 }, isQuoted: false }],
    [`\${2+"$2"}`, { slot: { kind: "at", position: 2 }, isQuoted: true }],
    [`\${12:+"\${12}"}`, { slot: { kind: "at", position: 12 }, isQuoted: true }],
  ])("parameterFormOf reads %s as words that stand only where they are set", (written, form) => {
    expect(parameterFormOf(written)).toMatchObject({ kind: "positional", isOptional: true });
    expect(parameterFormOf(written)).toMatchObject(form);
  });

  it.each([[`\${@: -1}`], [`\${@:$n}`], [`\${@:2:3}`], [`\${!#}`]])(
    "parameterFormOf reads %s as some of the words, unchanged",
    (written) => {
      expect(parameterFormOf(written)).toEqual({ kind: "open-positional", isWhole: true });
    },
  );

  it.each([
    [`\${1:-a.yaml}`, { kind: "positional-default", position: 1, fallback: "a.yaml" }],
    [`\${2-x}`, { kind: "positional-default", position: 2, fallback: "x" }],
  ])("parameterFormOf reads %s as a positional with a written default", (written, form) => {
    expect(parameterFormOf(written)).toEqual(form);
  });

  it.each([
    [`\${2:+"$@"}`],
    [`\${1:-$2}`],
    [`\${1:1}`],
    [`\${@:+-it}`],
    [`\${!#}`],
    [`\${1:+-it}`],
    [`\${X:-$1}`],
  ])("parameterFormOf reads %s as open", (written) => {
    expect(parameterFormOf(written).kind).toBe("open-positional");
  });

  it("parameterFormOf keeps the word an operator may give", () => {
    expect(parameterFormOf(`\${1:+-it}`)).toEqual({ kind: "open-positional", word: "-it" });
  });

  it.each([
    ["$X", { kind: "named", name: "X" }],
    [`\${X}`, { kind: "named", name: "X" }],
    [`\${a[@]}`, { kind: "named", name: "a", elements: "all" }],
    [`\${a[*]}`, { kind: "named", name: "a", elements: "star" }],
  ])("parameterFormOf reads %s as a named variable", (written, form) => {
    expect(parameterFormOf(written)).toMatchObject(form);
  });

  it.each([["$?"], ["$#"], ["$0"], [`\${#X}`], [`\${X:-y}`]])(
    "parameterFormOf reads %s as no parameter of the caller",
    (written) => {
      expect(parameterFormOf(written).kind).not.toBe("positional");
      expect(parameterFormOf(written).kind).not.toBe("open-positional");
    },
  );
});

describe("readsPositional", () => {
  it.each([
    ["x $1 y", true],
    [`\${@:2}`, true],
    ["$(echo $2)", true],
    [`$X \${#X} $?`, false],
    ["a.yaml", false],
  ])("readsPositional of %s is %s", (text, isRead) => {
    expect(readsPositional(text)).toBe(isRead);
  });
});

describe("makeArgumentOf", () => {
  it.each([
    ["$(1)", 1],
    [`\${2}`, 2],
    ["$1", 1],
    ["$(X)", undefined],
  ])("makeArgumentOf of %s is %s", (written, position) => {
    expect(makeArgumentOf(written)).toBe(position);
  });
});
