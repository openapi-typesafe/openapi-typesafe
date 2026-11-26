import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { urlInvalidError } from "../../src/adapters/redocly-loader/schema-load-errors.js";
import { runCli } from "../../src/cli/run-cli.js";
import openapiTS from "../../src/index.js";
import type { OpenAPITSOptions, SchemaSource } from "../../src/types.js";
import {
  createFakeCli,
  type FakeCli,
  fakePath,
  fakeRedoclyConfig,
} from "../fakes/cli-dependencies.js";

/**
 * Every location a user writes, in the CLI and in the Node API, written as a one-letter URL that
 * does not parse: each error says how to write a Windows path and shows no user info. A new
 * location input belongs in one of the tables below.
 */

const DRIVE_URL = "C://u:SECRET@[::1/x";
const DRIVE_HINT = "A Windows path has one slash after its drive";
const USER_INFO = ["u:", "SECRET"];
const CONFIG_PATH = fakePath("/work/redocly.yaml");

/** The text of a failure that a user may see: its message and its details. */
function shownText(error: unknown): string {
  const details = (error as { details?: unknown }).details;
  return `${(error as Error).message} ${JSON.stringify(details ?? {})}`;
}

function withConfig(cli: FakeCli, api: Readonly<Record<string, unknown>>): FakeCli {
  const apis = { api: { root: "a.yaml", ...api } };
  cli.redoclyConfigs.configs.set(CONFIG_PATH, fakeRedoclyConfig(apis, CONFIG_PATH));
  cli.redoclyConfigs.found = CONFIG_PATH;
  cli.files.files.set(CONFIG_PATH, "apis: {}");
  return cli;
}

function withStdin(cli: FakeCli): FakeCli {
  // The fake generator does not load: it fails as the loader fails for this text on stdin.
  cli.generator.failures.set("stdin", urlInvalidError(DRIVE_URL, "stream"));
  return cli;
}

const OUTPUT = { "x-openapi-ts": { output: "a.ts" } };

/** Each location input of the CLI: its arguments, and the fake CLI it runs with. */
const CLI_INPUTS: readonly (readonly [string, readonly string[], () => FakeCli])[] = [
  ["the schema argument", [DRIVE_URL, "-o", "a.ts"], createFakeCli],
  ["stdin", ["-o", "a.ts"], () => withStdin(createFakeCli())],
  ["-o", ["a.yaml", "-o", DRIVE_URL], createFakeCli],
  ["--local-ref-root", ["a.yaml", "-o", "a.ts", "--local-ref-root", DRIVE_URL], createFakeCli],
  ["--redocly", ["--redocly", DRIVE_URL], createFakeCli],
  ["an API's root", [], () => withConfig(createFakeCli(), { ...OUTPUT, root: DRIVE_URL })],
  [
    "an API's output",
    [],
    () => withConfig(createFakeCli(), { "x-openapi-ts": { output: DRIVE_URL } }),
  ],
  [
    "an API's local-ref-root",
    [],
    () =>
      withConfig(createFakeCli(), {
        "x-openapi-ts": { output: "a.ts", "local-ref-root": DRIVE_URL },
      }),
  ],
];

const DOCUMENT = { openapi: "3.1.0", info: { title: "a", version: "1" }, paths: {} };
// As JSON text: the document types do not take a `$ref` where a schema stands.
const REF_DOCUMENT = JSON.stringify({
  ...DOCUMENT,
  components: { schemas: { A: { $ref: `${DRIVE_URL}#/A` } } },
});

/** Each location input of the Node API: the source and the options it is given with. */
const API_INPUTS: readonly (readonly [string, () => SchemaSource, OpenAPITSOptions])[] = [
  ["a source string", () => DRIVE_URL, {}],
  ["a source stream", () => Readable.from([DRIVE_URL]), {}],
  ["a source Buffer", () => Buffer.from(DRIVE_URL), {}],
  ["cwd", () => DOCUMENT, { cwd: DRIVE_URL }],
  ["localRefRoot", () => DOCUMENT, { localRefRoot: DRIVE_URL }],
  ["a $ref", () => REF_DOCUMENT, {}],
];

describe("a one-letter URL that does not parse, in every location input", () => {
  it.each(CLI_INPUTS)(
    "the CLI with it as %s gives the drive hint and hides the user info",
    async (_name, args, make) => {
      const cli = make();

      const exitCode = await runCli(args, cli.deps);

      const errors = cli.logger.messages("error").join("\n");
      expect(exitCode).not.toBe(0);
      expect(errors).toContain(DRIVE_HINT);
      for (const secret of USER_INFO) {
        expect(errors).not.toContain(secret);
      }
    },
  );

  it.each(API_INPUTS)(
    "the Node API with it as %s gives the drive hint and hides the user info",
    async (_name, source, options) => {
      const failure = await openapiTS(source(), options).then(
        () => undefined,
        (error: unknown) => error,
      );

      const shown = shownText(failure);
      expect(shown).toContain(DRIVE_HINT);
      for (const secret of USER_INFO) {
        expect(shown).not.toContain(secret);
      }
    },
  );
});
