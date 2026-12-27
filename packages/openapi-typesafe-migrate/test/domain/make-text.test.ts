import { describe, expect, it } from "vitest";
import {
  appendMakeText,
  makeText,
  rangesMakeText,
} from "../../src/domain/make-scripts/make-text.js";
import { EmbeddedScriptBuilder } from "../../src/domain/source/embedded-script.js";
import { sourceSpan } from "../../src/domain/source/source-map.js";

/** The script of `range` of `text` as make gives it to a shell. */
function rangeScript(text: string, range: { start: number; end: number }) {
  const make = rangesMakeText(makeText(text), [range]);
  const builder = new EmbeddedScriptBuilder(text, range.start, make.holes);
  appendMakeText(builder, make, range);
  return builder.build("line");
}

describe("makeText", () => {
  // Make reads `$` at the end of a CRLF line as no reference, as at the end of an LF line.
  it.each(["a $\r\nb $(C)", "a $\nb $(C)"])("makeText reads no reference at %j", (text) => {
    const make = makeText(text);

    expect(make.holes.map((hole) => hole.span)).toEqual([
      { start: text.indexOf("$(C)"), end: text.length },
    ]);
  });
});

describe("rangesMakeText", () => {
  it("rangesMakeText makes each reference that ends in a range a hole of its own", () => {
    const text = "$(if a,$(B) c)";
    const start = text.indexOf("$(B)");

    const make = rangesMakeText(makeText(text), [{ start, end: text.indexOf(")") + 1 }]);

    expect(make.holes.map((hole) => hole.span)).toEqual([{ start, end: start + 4 }]);
  });

  it("rangesMakeText leaves out a reference that runs past the end of its range", () => {
    const text = "npx $(GEN) a";

    const make = rangesMakeText(makeText(text), [{ start: 0, end: text.indexOf("GEN") }]);

    expect(make.holes).toEqual([]);
  });

  it("rangesMakeText skips each $$ and reads the reference after it", () => {
    const text = "a $$b $(C)";

    const make = rangesMakeText(makeText(text), [{ start: 0, end: text.length }]);

    expect(make.holes.map((hole) => hole.span.start)).toEqual([text.indexOf("$(C)")]);
  });
});

describe("appendMakeText", () => {
  it("appendMakeText writes a $$ as one $ placed at both of its characters", () => {
    const text = "echo $$HOME";

    const script = rangeScript(text, { start: 0, end: text.length });

    expect(script.text).toBe("echo $HOME");
    expect(sourceSpan(script.map, { start: 5, end: 6 })).toEqual({ start: 5, end: 7 });
  });

  it("appendMakeText copies a reference that runs past the range as plain text up to its end", () => {
    const text = "npx $(GEN) a";
    const end = text.indexOf("GEN");

    const make = makeText(text);
    const builder = new EmbeddedScriptBuilder(text, 0, make.holes);

    appendMakeText(builder, make, { start: 0, end });

    expect(builder.build("line").text).toBe("npx $(");
  });

  it("appendMakeText reads a $$ that ends the range as one $", () => {
    const text = "a$$";

    const script = rangeScript(text, { start: 0, end: text.length });

    expect(script.text).toBe("a$");
    expect(sourceSpan(script.map, { start: 1, end: 2 })).toEqual({ start: 1, end: 3 });
  });

  it("appendMakeText copies the first $ of a $$ that the range cuts in two as it is", () => {
    const text = "a$$b";

    const script = rangeScript(text, { start: 0, end: 2 });

    expect(script.text).toBe("a$");
    expect(sourceSpan(script.map, { start: 0, end: 2 })).toEqual({ start: 0, end: 2 });
  });
});
