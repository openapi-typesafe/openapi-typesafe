import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/run-cli.js";
import {
  hasUrlScheme,
  isReadScheme,
  urlSchemeOf,
  withDriveHint,
  writtenSchemeOf,
} from "../../src/domain/location-text.js";
import { createFakeCli, fakePath, fakeUrl } from "../fakes/cli-dependencies.js";

describe("hasUrlScheme", () => {
  it.each([
    "https://example.com/a.yaml",
    "HTTP://example.com/a.yaml",
    "file:api.yaml",
    "FILE:api.yaml",
    "file:///a.yaml",
    "s3://b/a",
    "c://h/a.yaml",
    "C://h/a.yaml",
    "c:///a.yaml",
  ])("hasUrlScheme with %s is true", (location) => {
    expect(hasUrlScheme(location)).toBe(true);
  });

  it.each([
    "out:v2.ts",
    "spec:v2.yaml",
    "C:\\specs\\a.yaml",
    "C:/specs/a.yaml",
    "C:\\\\specs\\\\a.yaml",
    "c:\\\\h\\a.yaml",
    "a.yaml",
    "mailto:x",
    "s3:/b/a",
    "out:v2//x.ts",
    "1://h/a.yaml",
  ])("hasUrlScheme with %s is false", (location) => {
    expect(hasUrlScheme(location)).toBe(false);
  });
});

describe("urlSchemeOf", () => {
  it.each([
    ["S3://b/a", "s3:"],
    ["File:api.yaml", "file:"],
    ["https://example.com/a.yaml", "https:"],
    ["out:v2.ts", undefined],
    ["C:/specs/a.yaml", undefined],
    ["C://specs/a.yaml", "c:"],
  ])("urlSchemeOf with %s is %s", (location, scheme) => {
    expect(urlSchemeOf(location)).toBe(scheme);
  });
});

describe("isReadScheme", () => {
  it.each([
    ["file:", true],
    ["http:", true],
    ["https:", true],
    ["s3:", false],
    ["ftp:", false],
  ])("isReadScheme with %s is %s", (scheme, expected) => {
    expect(isReadScheme(scheme)).toBe(expected);
  });
});

describe("runCli: a path with a colon", () => {
  it("runCli with -o out:v2.ts and the schema spec:v2.yaml reads and writes those files", async () => {
    const cli = createFakeCli();

    const exitCode = await runCli(["spec:v2.yaml", "-o", "out:v2.ts"], cli.deps);

    expect(exitCode).toBe(0);
    expect(cli.generator.calls.map((call) => String(call.source))).toEqual([
      fakeUrl("/work/spec:v2.yaml"),
    ]);
    expect([...cli.files.files.keys()]).toEqual([fakePath("/work/out:v2.ts")]);
  });
});

const HINT =
  "A Windows path has one slash after its drive: C:/specs/a.yaml or file:///C:/specs/a.yaml";

describe("withDriveHint", () => {
  it.each([
    ["Refused", "C://h/x", `Refused. ${HINT}`],
    ["Refused.", "c://h/x", `Refused. ${HINT}.`],
    ["Refused.", new URL("C://h/x"), `Refused. ${HINT}.`],
    ["Refused.", "s3://h/x", "Refused."],
    ["Refused.", new URL("s3://h/x"), "Refused."],
    ["Refused.", "C:/specs/x", "Refused."],
    ["Refused.", "C:\\specs\\x", "Refused."],
    ["Refused.", undefined, "Refused."],
  ])("withDriveHint of %j for %s gives %j", (message, location, expected) => {
    expect(withDriveHint(message, location)).toBe(expected);
  });
});

describe("writtenSchemeOf", () => {
  it.each([
    ["S3://h/x", "S3:"],
    ["HTTP:h/x", "HTTP:"],
    ["out:v2.ts", undefined],
  ])("writtenSchemeOf of %j gives the scheme as written, %j", (location, scheme) => {
    expect(writtenSchemeOf(location)).toBe(scheme);
  });
});
