import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { commandArrayLine } from "../../src/application/command-arrays.js";

/**
 * The class guard of the array-command regressions of rounds 23 and 24: a command whose words
 * are the items of a list, in each list syntax of the data files (with comments, nesting and
 * each launcher), is found on the line of its old name; a list of names or of a name and a file
 * is data.
 */

const READERS = { json: createJsonTextReader(), yaml: createYamlTextReader() };
const lineIn = (path: string, text: string) => commandArrayLine(path, text, READERS);

describe("commandArrayLine", () => {
  it.each([
    ["a.toml", 'app = ["npx", "openapi-typescript", "a.yaml"]\n', 1],
    ["a.toml", 'app = [\n  "npx", # runner\n  "openapi-typescript",\n]\n', 3],
    ["a.toml", "app = ['npx', 'openapi-typescript', 'a.yaml']\n", 1],
    ["a.json", '{"cmd": ["npx", "-y", "openapi-typescript"]}', 1],
    ["a.json", '{"cmd": [\n  "openapi-typescript",\n  "-o"\n]}', 2],
    ["a.json", '{"cmd": [["npx", "openapi-typescript"], ["echo", "x"]]}', 1],
    ["a.json", '{"run": [{"cmd": ["yarn", "openapi-typescript", "a.yaml"]}]}', 1],
    ["a.json", '{"cmd": ["node", "node_modules/.bin/openapi-typescript", "a.yaml"]}', 1],
    ["a.json", '{"cmd": ["node_modules/.bin/openapi-typescript"]}', 1],
    ["a.json", '{"cmd": ["npm", "exec", "--", "openapi-typescript"]}', 1],
    ["a.json", '{"cmd": ["openapi-typescript", "specs/", "--output", "out"]}', 1],
    ["a.jsonc", '{\n  "cmd": [\n    "npx", // runner\n    "openapi-typescript"\n  ]\n}', 4],
    ["a.jsonc", '{ "cmd": ["npx", /* runner */ "openapi-typescript"] }', 1],
    ["a.json5", "{ cmd: ['npx', 'openapi-typescript', 'a.yaml',], }", 1],
    ["a.yaml", "cmd: [npx, openapi-typescript, a.yaml]\n", 1],
    ["a.yaml", "cmd: [npx, # runner\n  openapi-typescript, a.yaml]\n", 2],
    ["a.yaml", "cmd:\n  - npx\n  # the generator\n  - 'openapi-typescript'\n", 4],
    ["a.yaml", "jobs:\n  - - npx\n    - openapi-typescript\n", 3],
  ])("commandArrayLine finds the command in %s: %s", (path, text, line) => {
    expect(lineIn(path, text)).toBe(line);
  });

  // Regression guard: the round 24 tree reader read each list alone, so a pm2-style entry whose
  // launcher is a sibling key (`"script": "npx", "args": [...]`) lost its command.
  it.each([
    ["a.json", '{"apps": [{"script": "npx", "args": ["openapi-typescript", "a.yaml"]}]}', 1],
    ["a.json", '{\n  "script": "npx",\n  "args": [\n    "openapi-typescript"\n  ]\n}', 4],
    ["a.yaml", "script: npx\nargs:\n  - openapi-typescript\n  - a.yaml\n", 3],
  ])(
    "commandArrayLine finds a list whose launcher is a sibling value in %s: %s",
    (path, text, line) => {
      expect(lineIn(path, text)).toBe(line);
    },
  );

  // A YAML file its parser rejects (an open flow list) is scanned: its block lists too.
  it.each([
    ["quoted items", 'cmd:\n  - "npx"\n  - "openapi-typescript"\nbroken: [\n', 3],
    ["a lone quote before the list", "a:\n  - '\ncmd:\n  - npx\n  - openapi-typescript\nb: [\n", 5],
  ])(
    "commandArrayLine finds the command of a block list with %s in a rejected YAML file",
    (_, text, line) => {
      expect(lineIn("a.yaml", text)).toBe(line);
    },
  );

  it("commandArrayLine reads block items of two indents as two lists in a rejected file", () => {
    expect(
      lineIn("a.yaml", "cmd:\n  - npx\n    - openapi-typescript\nbroken: [\n"),
    ).toBeUndefined();
  });

  it.each([
    ["a.json", '{"names": ["openapi-typescript", "zod"]}'],
    ["a.json", '{"script": "echo", "args": ["openapi-typescript"]}'],
    ["a.json", '{"pairs": [["openapi-typescript", "spec.yaml"]]}'],
    ["a.json", '{"cmd": ["echo", "openapi-typescript"]}'],
    ["a.json", '{"cmd": ["node", "openapi-typescript"]}'],
    ["a.toml", 'openapi-typescript = "7.0.0"\n'],
    ["a.yaml", "tools:\n  - openapi-typescript\n  - openapi.yaml\n"],
    ["a.json", '{"cmd": ["npx", "openapi-typesafe"]}'],
  ])("commandArrayLine finds no command in %s: %s", (path, text) => {
    expect(lineIn(path, text)).toBeUndefined();
  });
});
