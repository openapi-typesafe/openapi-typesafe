import { describe, expect, it } from "vitest";
import { DEFAULT_PRINT_OPTIONS } from "../../../src/application/print/print-options.js";
import { TextWriter } from "../../../src/application/print/text-writer.js";

describe("TextWriter", () => {
  it("text joins everything written, indented where a line starts", () => {
    const writer = new TextWriter(DEFAULT_PRINT_OPTIONS);

    writer.write("a {");
    writer.writeLine();
    writer.increaseIndent();
    writer.write("b;");
    writer.writeLine();

    expect(writer.text).toBe("a {\n    b;\n");
  });

  it("text read before more is written still gives the whole text after it", () => {
    const writer = new TextWriter(DEFAULT_PRINT_OPTIONS);
    writer.write("first");

    const early = writer.text;
    writer.rawWrite(" second");

    expect(early).toBe("first");
    expect(writer.text).toBe("first second");
    expect(writer.text).toBe("first second");
  });

  it("text keeps every part and its order across many parts written", () => {
    const writer = new TextWriter(DEFAULT_PRINT_OPTIONS);
    const PART_COUNT = 20_000;
    for (let at = 0; at < PART_COUNT; at += 1) {
      writer.rawWrite(`${at},`);
    }

    const text = writer.text;

    expect(text).toBe(Array.from({ length: PART_COUNT }, (_, at) => `${at},`).join(""));
  });
});
