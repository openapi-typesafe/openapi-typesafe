import { fileURLToPath, pathToFileURL } from "node:url";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fileUrlOf, resolveLocationUrl } from "../../src/cli/cli-output.js";
import { runCli } from "../../src/cli/run-cli.js";
import { createFakeCli, type FakeCli, fakePath, fakeRedoclyConfig, fakeUrl } from "../fakes/cli-dependencies.js";

/**
 * A backslash in a path separates folders on every system, as in openapi-typescript: a
 * `redocly.yaml` written on Windows (`output: .\gen\a.ts`) names the same files in a CI job on
 * Linux, where the system takes the text for the name of one file.
 */

const CONFIG_PATH = fakePath("/work/api/redocly.yaml");

function withConfig(cli: FakeCli, apis: Record<string, Record<string, unknown>>, configPath = CONFIG_PATH): FakeCli {
  cli.redoclyConfigs.configs.set(configPath, fakeRedoclyConfig(apis, configPath));
  cli.redoclyConfigs.found = configPath;
  return cli;
}

function writtenFiles(cli: FakeCli): string[] {
  return [...cli.files.files.keys()];
}

describe("resolveLocationUrl: backslashes in a path", () => {
  it("resolveLocationUrl reads any mix of separators as the path with slashes", async () => {
    const segment = fc.constantFrom("a", "b c", "..", ".", "#x", "%20", "out:v2.ts");
    const separators = fc.array(fc.constantFrom("/", "\\"), { minLength: 3, maxLength: 3 });
    await fc.assert(
      fc.property(fc.array(segment, { minLength: 4, maxLength: 4 }), separators, (parts, written) => {
        const joined = parts.map((part, at) => `${part}${written[at] ?? ""}`).join("");

        expect(resolveLocationUrl(joined, new URL(fakeUrl("/work/api/x")))).toEqual(
          resolveLocationUrl(parts.join("/"), new URL(fakeUrl("/work/api/x"))),
        );
      }),
    );
  });

  it("resolveLocationUrl with an encoded backslash in a file: URL keeps it in the URL", () => {
    const { href } = resolveLocationUrl("file:a%5Cb.yaml", new URL(fakeUrl("/work/x")));

    expect(href).toBe(`${fakeUrl("/work")}/a%5Cb.yaml`);
  });

  it("fileUrlOf keeps a path the system gave as it is", () => {
    const found = fakePath("/work/a\\b/redocly.yaml");

    expect(fileUrlOf(found, new URL(fakeUrl("/work/x")))).toEqual(pathToFileURL(found));
  });
});

describe("runCli: backslashes in the paths of the command line", () => {
  it("runCli reads the schema and writes the output in their folders", async () => {
    const cli = createFakeCli();

    const exitCode = await runCli([".\\specs\\a.yaml", "-o", "gen\\a.ts"], cli.deps);

    expect(exitCode).toBe(0);
    expect(cli.generator.calls.map(({ source }) => String(source))).toEqual([fakeUrl("/work/specs/a.yaml")]);
    expect(writtenFiles(cli)).toEqual([fakePath("/work/gen/a.ts")]);
  });

  it("runCli --redocly finds the config in its folder", async () => {
    const cli = createFakeCli();
    cli.redoclyConfigs.configs.set("config/redocly.yaml", fakeRedoclyConfig({}));

    expect(await runCli(["a.yaml", "--redocly", "config\\redocly.yaml"], cli.deps)).toBe(0);
  });

  it("runCli --local-ref-root limits the $refs to that folder", async () => {
    const cli = createFakeCli();

    await runCli(["a.yaml", "--local-ref-root", "specs\\shared"], cli.deps);

    expect(cli.generator.calls[0]?.options.localRefRoot).toEqual(new URL(fakeUrl("/work/specs/shared")));
  });

  it("runCli with -o in another spelling of the schema path does not overwrite the schema", async () => {
    const cli = createFakeCli();
    cli.files.files.set(fakePath("/work/specs/a.yaml"), "openapi: 3.1.0");

    const exitCode = await runCli(["specs/a.yaml", "-o", "specs\\a.yaml"], cli.deps);

    expect(exitCode).toBe(2);
    expect(cli.logger.messages("error")[0]).toContain("(CLI_OUTPUT_IS_INPUT)");
  });

  it.each(["gen\\", "gen\\.", "gen\\sub\\.."])("runCli with -o %s (a directory) exits with 2", async (output) => {
    const cli = createFakeCli();

    expect(await runCli(["a.yaml", "-o", output], cli.deps)).toBe(2);
    expect(cli.logger.messages("error")[0]).toContain("(CLI_OUTPUT_INVALID)");
    expect(writtenFiles(cli)).toEqual([]);
  });
});

describe("runCli: backslashes in redocly.yaml", () => {
  it("runCli reads root and local-ref-root and writes output in their folders", async () => {
    const settings = { output: ".\\gen\\a.ts", "local-ref-root": "..\\shared" };
    const cli = withConfig(createFakeCli(), {
      a: { root: ".\\specs\\a.yaml", "x-openapi-ts": settings },
    });

    expect(await runCli([], cli.deps)).toBe(0);

    const [call] = cli.generator.calls;
    expect(String(call?.source)).toBe(fakeUrl("/work/api/specs/a.yaml"));
    expect(call?.options.localRefRoot).toEqual(new URL(fakeUrl("/work/shared")));
    expect(writtenFiles(cli)).toEqual([fakePath("/work/api/gen/a.ts")]);
  });

  it("runCli with one output in two spellings fails both APIs", async () => {
    const cli = withConfig(createFakeCli(), {
      a: { root: "a.yaml", "x-openapi-ts": { output: "gen/a.ts" } },
      b: { root: "b.yaml", "x-openapi-ts": { output: ".\\gen\\a.ts" } },
    });

    expect(await runCli([], cli.deps)).toBe(2);
    expect(cli.logger.messages("error").filter((line) => line.includes("(CLI_OUTPUT_DUPLICATE)"))).toHaveLength(2);
    expect(writtenFiles(cli)).toEqual([]);
  });
});

/**
 * The system gives the path of the config it found, so there a backslash is part of a folder's
 * name where the system allows that (Linux, macOS), and no separator to rewrite.
 */
describe("runCli: a redocly.yaml in a folder with a backslash in its name", () => {
  const configPath = fakePath("/work/d\\e/redocly.yaml");
  const inFolder = (name: string) => new URL(name, pathToFileURL(configPath));

  it("runCli reads root and writes output next to the config", async () => {
    const apis = { a: { root: "a.yaml", "x-openapi-ts": { output: "a.ts" } } };
    const cli = withConfig(createFakeCli(), apis, configPath);

    expect(await runCli([], cli.deps)).toBe(0);

    expect(cli.generator.calls.map(({ source }) => String(source))).toEqual([inFolder("a.yaml").href]);
    expect(writtenFiles(cli)).toEqual([fileURLToPath(inFolder("a.ts"))]);
  });

  it("runCli with that config as the output does not overwrite it", async () => {
    const apis = { a: { root: "a.yaml", "x-openapi-ts": { output: "redocly.yaml" } } };
    const cli = withConfig(createFakeCli(), apis, configPath);

    expect(await runCli([], cli.deps)).toBe(2);

    expect(cli.logger.messages("error")[0]).toContain("(CLI_OUTPUT_IS_INPUT)");
    expect(writtenFiles(cli)).toEqual([]);
  });
});

describe("runCli: secrets next to backslashes", () => {
  it("runCli hides the query of a URL written with backslashes", async () => {
    const cli = createFakeCli();

    await runCli(["https:\\\\example.com\\a.yaml?key=URL-SECRET", "-o", "gen\\a.ts"], cli.deps);

    expect(cli.console.infoLines.at(-1)).toBe("🚀 https:\\\\example.com\\a.yaml?*** → *gen\\a.ts* [5ms]");
  });
});
