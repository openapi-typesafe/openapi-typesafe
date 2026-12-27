import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execa } from "execa";
import stripAnsi from "strip-ansi";
import { afterAll, describe, expect, it } from "vitest";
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
 * location input belongs in one of the tables below. The CLI's `$ref` row runs the built CLI,
 * since the fake generator loads no document; it needs `pnpm run build`.
 */

const DRIVE_URL = "C://u:SECRET@[::1/x";
const DRIVE_HINT = "A Windows path has one slash after its drive";
const USER_INFO = ["u:", "SECRET"];
const CONFIG_PATH = fakePath("/work/redocly.yaml");
const CLI = fileURLToPath(new URL("../../bin/cli.js", import.meta.url));
const BUILT_CLI_TIMEOUT_MS = 30_000;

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
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "openapi-typesafe-drive-hint-"));
const REF_FILE = path.join(workDir, "ref.json");
fs.writeFileSync(REF_FILE, REF_DOCUMENT);

afterAll(() => {
  fs.rmSync(workDir, { recursive: true, force: true });
});

/** Each location input of the Node API: the source and the options it is given with. */
const API_INPUTS: readonly (readonly [string, () => SchemaSource, OpenAPITSOptions])[] = [
  ["a source string", () => DRIVE_URL, {}],
  ["a source stream", () => Readable.from([DRIVE_URL]), {}],
  ["a source Buffer", () => Buffer.from(DRIVE_URL), {}],
  ["cwd", () => DOCUMENT, { cwd: DRIVE_URL }],
  ["localRefRoot", () => DOCUMENT, { localRefRoot: DRIVE_URL }],
  ["a $ref of a JSON text source", () => REF_DOCUMENT, {}],
  ["a $ref of an object source", (): SchemaSource => JSON.parse(REF_DOCUMENT), {}],
  ["a $ref of a file: source", () => pathToFileURL(REF_FILE), {}],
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

  it(
    "the CLI with it as a $ref gives the drive hint and hides the user info",
    async () => {
      const result = await execa("node", [CLI, REF_FILE, "-o", "a.ts"], {
        cwd: workDir,
        reject: false,
      });

      const errors = stripAnsi(result.stderr);
      expect(result.exitCode).not.toBe(0);
      expect(errors).toContain(DRIVE_HINT);
      for (const secret of USER_INFO) {
        expect(errors).not.toContain(secret);
      }
    },
    BUILT_CLI_TIMEOUT_MS,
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
