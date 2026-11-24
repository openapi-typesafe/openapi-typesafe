import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { refForbiddenError } from "../../src/adapters/redocly-loader/schema-load-errors.js";
import { runCli } from "../../src/cli/run-cli.js";
import openapiTS, { type OpenAPITypesafeError } from "../../src/index.js";
import { createFakeCli, type FakeCli, fakePath, fakeRedoclyConfig } from "../fakes/cli-dependencies.js";

/**
 * One letter before `//` is a URL scheme, as for longer schemes: the generator reads no such URL,
 * so every location written so (a root, a `$ref`, an output, a local root, a cwd, a Redocly
 * config) is refused with its secrets hidden and a hint on how to write a Windows path. One
 * letter before one slash or backslash stays a drive path.
 */

const SECRET = "ONE-LETTER-SECRET";
const ONE_LETTER_URLS = [
  [`c://tok:${SECRET}@h.example/x.yaml`, "c://***@h.example/x.yaml"],
  [`C://tok:${SECRET}@h.example/x.yaml`, "C://***@h.example/x.yaml"],
  [`c:///tok:${SECRET}@h.example/x.yaml`, "c:///***@h.example/x.yaml"],
] as const;
const DRIVE_HINT = "A Windows path has one slash after its drive: C:/specs/a.yaml";
const ONE_LETTER_LOCATION = `C://tok:${SECRET}@h.example/specs/`;
const CONFIG_PATH = fakePath("/work/redocly.yaml");
const DOCUMENT = { openapi: "3.1.0", info: { title: "t", version: "1" }, paths: {} };
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "openapi-typesafe-one-letter-"));

afterAll(() => {
  fs.rmSync(workDir, { recursive: true, force: true });
});

async function failureOf(run: () => Promise<unknown>): Promise<OpenAPITypesafeError> {
  try {
    await run();
  } catch (error) {
    return error as OpenAPITypesafeError;
  }
  throw new Error("expected a failure");
}

/** Every line the CLI printed or logged. */
function printed(cli: FakeCli): string {
  const logged = cli.logger.lines.map((line) => line.message);
  return [...cli.console.infoLines, ...cli.console.noticeLines, ...logged].join("\n");
}

/** A CLI whose `redocly.yaml` has one API with these `x-openapi-ts` settings. */
function cliWithApiSettings(settings: Record<string, string>): FakeCli {
  const cli = createFakeCli();
  const apis = { main: { root: "a.yaml", "x-openapi-ts": { output: "a.ts", ...settings } } };
  cli.redoclyConfigs.configs.set(CONFIG_PATH, fakeRedoclyConfig(apis, CONFIG_PATH));
  cli.redoclyConfigs.found = CONFIG_PATH;
  return cli;
}

/** A document file whose one response schema is the `$ref`. */
function documentWithRef(ref: string, name: string): URL {
  const content = { "application/json": { schema: { $ref: `${ref}#/X` } } };
  const responses = { "200": { description: "ok", content } };
  const info = { title: "t", version: "1" };
  const document = { openapi: "3.1.0", info, paths: { "/u": { get: { responses } } } };
  const file = path.join(workDir, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify(document));
  return pathToFileURL(file);
}

describe("one-letter schemes", () => {
  it.each(ONE_LETTER_URLS)("openapiTS with the root %j refuses it with a hint", async (url, shown) => {
    const error = await failureOf(() => openapiTS(url, { silent: true }));

    expect(error.code).toBe("SCHEMA_SOURCE_INVALID");
    expect(error.message).toContain(`The schema ${shown} is a ${url.slice(0, 2)} URL`);
    expect(error.message).toContain(DRIVE_HINT);
    expect(JSON.stringify({ message: error.message, details: error.details })).not.toContain(SECRET);
  });

  it.each(ONE_LETTER_URLS)("openapiTS with the $ref %j refuses it with a hint", async (ref) => {
    const document = documentWithRef(ref, `ref-${ONE_LETTER_URLS.findIndex(([url]) => url === ref)}`);

    const error = await failureOf(() => openapiTS(document, { silent: true }));

    expect(error.code).toBe("SCHEMA_REF_FORBIDDEN");
    expect(error.message).toContain(`Refused to load ${error.details.ref}: `);
    expect(error.message).toContain(DRIVE_HINT);
    expect(JSON.stringify({ message: error.message, details: error.details })).not.toContain(SECRET);
  });

  it("openapiTS with a refused $ref of a longer scheme gives no drive hint", async () => {
    const document = documentWithRef("s3://bucket/x.yaml", "ref-s3");

    const error = await failureOf(() => openapiTS(document, { silent: true }));

    expect(error.code).toBe("SCHEMA_REF_FORBIDDEN");
    expect(error.message).not.toContain(DRIVE_HINT);
  });

  it("refForbiddenError of a one-letter $ref in a remote document gives no drive hint", () => {
    const details = { reason: "local-ref-from-remote", base: "https://h.example/a.yaml" } as const;

    const error = refForbiddenError("c://h.example/x.yaml", details);

    expect(error.message).not.toContain(DRIVE_HINT);
  });

  it.each([
    ["-o", ["a.yaml", "-o", ONE_LETTER_LOCATION], "CLI_OUTPUT_INVALID"],
    ["--local-ref-root", ["a.yaml", "--local-ref-root", ONE_LETTER_LOCATION], "CLI_FLAG_INVALID"],
    ["--redocly", ["a.yaml", "--redocly", ONE_LETTER_LOCATION], "CLI_FLAG_INVALID"],
  ])("runCli with %s of a one-letter scheme refuses it with a hint", async (_flag, args, code) => {
    const cli = createFakeCli();

    expect(await runCli(args, cli.deps)).toBe(2);

    const [message] = cli.logger.messages("error");
    expect(message).toContain(DRIVE_HINT);
    expect(message).toMatch(new RegExp(`\\(${code}\\)$`));
    expect(printed(cli)).not.toContain(SECRET);
  });

  it.each([
    ["output", { output: `${ONE_LETTER_LOCATION}a.ts` }, "CLI_OUTPUT_INVALID"],
    ["localRefRoot", { localRefRoot: ONE_LETTER_LOCATION }, "CLI_CONFIG_INVALID"],
  ])("runCli with the API setting %s of a one-letter scheme refuses it with a hint", async (_name, settings, code) => {
    const cli = cliWithApiSettings(settings);

    expect(await runCli([], cli.deps)).not.toBe(0);

    const [message] = cli.logger.messages("error");
    expect(message).toContain(DRIVE_HINT);
    expect(message).toContain(`(${code})`);
    expect(printed(cli)).not.toContain(SECRET);
  });

  it.each([
    ["cwd", { cwd: ONE_LETTER_LOCATION }],
    ["cwd", { cwd: new URL(ONE_LETTER_LOCATION) }],
    ["localRefRoot", { localRefRoot: ONE_LETTER_LOCATION }],
    ["localRefRoot", { localRefRoot: new URL(ONE_LETTER_LOCATION) }],
  ])("openapiTS with the option %s of a one-letter scheme refuses it with a hint", async (option, options) => {
    const error = await failureOf(() => openapiTS(DOCUMENT, { silent: true, ...options }));

    expect(error.code).toBe("OPTION_INVALID");
    expect(error.details).toEqual({ option });
    expect(error.message).toContain(DRIVE_HINT);
    expect(error.message).not.toContain(SECRET);
  });

  it("openapiTS with the option cwd of a longer scheme gives no drive hint", async () => {
    const error = await failureOf(() => openapiTS(DOCUMENT, { silent: true, cwd: "s3://h/specs/" }));

    expect(error.code).toBe("OPTION_INVALID");
    expect(error.message).not.toContain(DRIVE_HINT);
  });

  it.each(["C:/specs/x.yaml", "C:\\specs\\x.yaml", "C:\\\\specs\\\\x.yaml"])(
    "openapiTS with the $ref %j reads it as a path",
    async (ref) => {
      const document = documentWithRef(ref, "ref-drive");

      const error = await failureOf(() => openapiTS(document, { silent: true }));

      expect(error.code).not.toBe("SCHEMA_REF_FORBIDDEN");
      expect(error.message).toContain("ENOENT");
    },
  );
});
