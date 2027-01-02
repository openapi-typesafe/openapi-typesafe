import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseCliArguments } from "../../src/cli/cli-arguments.js";

/** Short flags and their aliases: a value is read in full or refused, never cut in silence. */

const INVALID = expect.objectContaining({ code: "CLI_FLAG_INVALID" });

describe("parseCliArguments: short aliases with two dashes", () => {
  it.each([
    [["--o", "out.ts"], { output: "out.ts" }],
    [["--o=out.ts"], { output: "out.ts" }],
    [["--c", "r.yaml"], { redocly: "r.yaml" }],
    [["--c=r.yaml"], { redocly: "r.yaml" }],
    [["--t"], { generatorFlags: { exportType: true } }],
    [["--t=false"], { generatorFlags: { exportType: false } }],
    [["--no-t"], { generatorFlags: { exportType: false } }],
  ])("parseCliArguments with %j reads the flag of the alias", (flags, expected) => {
    expect(parseCliArguments([...flags, "a.yaml"])).toMatchObject({
      ...expected,
      input: "a.yaml",
      unknownFlags: [],
    });
  });

  it.each(["--t=yes", "--no-t=true", "--no-o", "--no-c", "--o=", "--c="])(
    "parseCliArguments with %s fails as the long flag does",
    (flag) => {
      expect(() => parseCliArguments([flag, "a.yaml"])).toThrow(INVALID);
    },
  );

  it.each(["--O=out.ts", "--no-T", "--x"])("parseCliArguments with %s names an unknown flag", (flag) => {
    const args = parseCliArguments([flag, "a.yaml"]);

    expect(args).toMatchObject({ input: "a.yaml", output: undefined, generatorFlags: {} });
    expect(args.unknownFlags).toEqual([flag.split("=")[0]]);
  });
});

describe("parseCliArguments: values attached to a short flag", () => {
  it.each([
    ["-o./gen/api.ts", "./gen/api.ts"],
    ["-o../api.ts", "../api.ts"],
    ["-o/abs/api.ts", "/abs/api.ts"],
    ["-o./a=b.ts", "./a=b.ts"],
    ["-o.ts", ".ts"],
    ["-o5.ts", "5.ts"],
    ["-o_api.ts", "_api.ts"],
    ["-o=api.ts", "api.ts"],
  ])("parseCliArguments with %s writes to %s", (flag, output) => {
    expect(parseCliArguments([flag, "a.yaml"])).toMatchObject({ input: "a.yaml", output, unknownFlags: [] });
  });

  it.each(["-oo.ts", "-oapi.ts", "-ogen/api.ts", "-output=api.ts", "-co", "-tco", "-cr.yaml"])(
    "parseCliArguments with %s, a letter right after a value flag, fails",
    (flag) => {
      expect(() => parseCliArguments([flag, "a.yaml"])).toThrow(INVALID);
    },
  );

  it("parseCliArguments names the flag whose value starts with a letter", () => {
    expect(() => parseCliArguments(["-oo.ts", "a.yaml"])).toThrow(
      "-oo.ts: -o takes a value. Put a space or = between -o and its value; in a group of short " +
        "flags, -o must be the last one.",
    );
  });

  it("parseCliArguments hides the secrets of a URL right after a value flag", () => {
    expect(() => parseCliArguments(["-ohttps://user:SECRET@host/a.ts?key=SECRET"])).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("SECRET") }),
    );
  });

  it.each(["-t./gen", "-t5", "-t-", "-xt=yes"])(
    "parseCliArguments with %s, a boolean flag with another value, fails",
    (flag) => {
      expect(() => parseCliArguments([flag, "a.yaml"])).toThrow(INVALID);
    },
  );

  it("parseCliArguments never cuts a path attached to -o", async () => {
    await fc.assert(
      fc.property(fc.string({ minLength: 1 }), (value) => {
        let output: string | undefined;
        try {
          output = parseCliArguments([`-o${value}`]).output;
        } catch (error) {
          expect(error).toEqual(INVALID);
          return;
        }
        expect(output).toBe(value.startsWith("=") ? value.slice(1) : value);
      }),
    );
  });
});

describe("parseCliArguments: groups of short flags", () => {
  it.each([
    [["-to", "out.ts"], { output: "out.ts", generatorFlags: { exportType: true }, unknownFlags: [] }],
    [["-to=out.ts"], { output: "out.ts", generatorFlags: { exportType: true }, unknownFlags: [] }],
    [["-xt"], { generatorFlags: { exportType: true }, unknownFlags: ["-x"] }],
    [["-x5"], { generatorFlags: {}, unknownFlags: ["-x"] }],
    [["-é"], { generatorFlags: {}, unknownFlags: ["-é"] }],
  ])("parseCliArguments with %j reads each letter as a flag", (flags, expected) => {
    expect(parseCliArguments([...flags, "a.yaml"])).toMatchObject({ ...expected, input: "a.yaml" });
  });

  it("parseCliArguments keeps a negative number and - as inputs", () => {
    expect(parseCliArguments(["-5"]).input).toBe("-5");
    expect(parseCliArguments(["-"]).input).toBe("-");
  });

  it("parseCliArguments keeps a group after -- as the input", () => {
    expect(parseCliArguments(["--", "-oo.ts"]).input).toBe("-oo.ts");
  });
});
