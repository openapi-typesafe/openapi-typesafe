import { describe, expect, it } from "vitest";
import { commandArrayLine } from "../../src/application/command-arrays.js";

/**
 * The class guard of the array-command regression of round 23: a command whose words are the
 * items of a list, in each list syntax of the data files, is found on the line of its old name.
 */

describe("commandArrayLine", () => {
  it.each([
    ["a TOML inline list", 'app = ["npx", "openapi-typescript", "a.yaml"]\n', 1],
    ["a TOML list across lines", 'app = [\n  "npx",\n  "openapi-typescript",\n]\n', 3],
    ["a JSON list after a launcher option", '{"cmd": ["npx", "-y", "openapi-typescript"]}', 1],
    ["a JSON list of the generator first", '{"cmd": [\n  "openapi-typescript",\n  "-o"\n]}', 2],
    ["a pnpm dlx list", "{\"args\": ['pnpm', 'dlx', 'openapi-typescript']}", 1],
    ["a YAML flow list", "cmd: [npx, openapi-typescript, a.yaml]\n", 1],
    ["a YAML block list", "cmd:\n  - npx\n  - 'openapi-typescript'\n  - a.yaml\n", 3],
  ])("commandArrayLine finds the command in %s", (_, text, line) => {
    expect(commandArrayLine(text)).toBe(line);
  });

  it.each([
    ["a list of names", '{"names": ["openapi-typescript", "zod"]}'],
    ["a name after another program", '{"cmd": ["echo", "openapi-typescript"]}'],
    ["a TOML version", 'openapi-typescript = "7.0.0"\n'],
    ["a block list of names", "names:\n  - openapi-typescript\n  - zod\n"],
    ["no old name", '{"cmd": ["npx", "openapi-typesafe"]}'],
  ])("commandArrayLine finds no command in %s", (_, text) => {
    expect(commandArrayLine(text)).toBeUndefined();
  });
});
