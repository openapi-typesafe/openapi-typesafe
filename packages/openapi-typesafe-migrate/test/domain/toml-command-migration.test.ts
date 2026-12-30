import { describe, expect, it } from "vitest";
import { migrateTomlCommands } from "../../src/domain/toml-command-migration.js";

/** The commands of TOML tasks: what is renamed, what is kept with a step, what is no command. */

const NAME = "openapi-typescript";
const migrated = (text: string) => migrateTomlCommands(text, "mise.toml", undefined);
const task = (value: string): string => `[tasks.gen]\nrun = ${value}\n`;
/** The text with the name and the short old flag renamed. */
const renamed = (text: string): string =>
  text.replaceAll(NAME, "openapi-typesafe").replaceAll(/ -it\b/g, " --immutable");

describe("migrateTomlCommands", () => {
  it.each([
    ["a line", task('"npx openapi-typescript a.yaml -o b.ts -it"')],
    [
      "a list of commands",
      task('[\n  "echo a", # x\n  "cd web && npx openapi-typescript a.yaml",\n]'),
    ],
    ["a literal string", task("'npx openapi-typescript \"a b.yaml\" -it'")],
    ["escaped quotes", task('"npx openapi-typescript \\"a b.yaml\\" -it"')],
    ["a multi-line string", task('"""\nset -e\nnpx openapi-typescript \\\n  a.yaml -it\n"""')],
    ["a joined line of the shell", task("'''\nnpx openapi-typescript \\\n  a.yaml -it\n'''")],
    ["an expansion of the shell", task("'''\nnpx openapi-typescript \"$SPEC\" -o b.ts\n'''")],
    ["a template as the spec", task('"npx openapi-typescript {{config_root}}/a.yaml -o b.ts"')],
    ["a template as a value", task('"npx openapi-typescript a.yaml -o {{ out }}/b.ts"')],
    ["a nested shell", task('"bash -c \\"npx openapi-typescript a.yaml -it\\""')],
    ["a shell beside it", `${task('"npx openapi-typescript a.yaml"')}shell = "bash -euc"\n`],
    ["a shell shebang", task('"""\n#!/usr/bin/env bash\nnpx openapi-typescript a.yaml\n"""')],
    ["an entry of tasks", '[tool.pixi.tasks]\ngen = "npx openapi-typescript a.yaml -it"\n'],
    ["an inline task", '[tasks]\ngen = { cmd = "npx openapi-typescript a.yaml", cwd = "x" }\n'],
    ["dotted keys", 'tasks.gen.run = "npx openapi-typescript a.yaml -it"\n'],
    ["a folder of npm", task('"npx --prefix web openapi-typescript a.yaml"')],
  ])("migrateTomlCommands renames %s", (_, text) => {
    const result = migrated(text);

    expect(result.text).toBe(renamed(text));
    expect(result.text).not.toBe(text);
    expect(result.manualSteps).toEqual([]);
  });

  it.each([
    ["Windows line ends", "[tasks.a]\r\nrun = '''\r\nnpx openapi-typescript a.yaml -it\r\n'''\r\n"],
    ["a byte order mark", '\uFEFF[tasks.a]\nrun = "npx openapi-typescript a.yaml -it"\n'],
    [
      "characters beyond the first plane",
      task('"echo \u{1F600}\\U0001F600; npx openapi-typescript a -it"'),
    ],
  ])("migrateTomlCommands keeps %s", (_, text) => {
    expect(migrated(text).text).toBe(renamed(text));
  });

  it.each([
    ["a template after the spec", "a.yaml {{ flags }}", "{{ flags }}"],
    [
      "a template joined to a flag",
      "a.yaml --enum{% if c %} --check{% endif %}",
      "--enum{% if c %}",
    ],
    ["an old flag before a template", "a.yaml{% if c %} -it{% endif %}", "-it{% endif %}"],
    ["two templates in one word", "{{ a }}{{ b }}", "{{ a }}{{ b }}"],
    ["a variable at a flag place", "a.yaml $FLAGS", "$FLAGS"],
  ])("migrateTomlCommands keeps the name with a step at %s", (_, words, blockedBy) => {
    const text = task(`'npx openapi-typescript ${words}'`);

    const result = migrated(text);

    expect(result.text).toBe(text);
    expect(result.manualSteps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", location: "mise.toml:2", blockedBy }),
    ]);
  });

  it("migrateTomlCommands with an old flag that a template fills names it as written", () => {
    const result = migrated(task("'npx openapi-typescript a.yaml --immutable-types={{ x }}'"));

    expect(result.manualSteps).toContainEqual({
      kind: "old-flag-left",
      location: "mise.toml:2",
      flag: "--immutable-types={{ x }}",
    });
  });

  it.each([
    ["a pinned version", "'npx openapi-typescript@7.0.0 a.yaml'", "versioned-command"],
    ["an escape in the name", '"npx openapi\\u002Dtypescript a.yaml"', "old-name-in-command"],
  ])("migrateTomlCommands keeps %s with a step", (_, value, kind) => {
    const result = migrated(task(value));

    expect(result.text).toBe(task(value));
    expect(result.manualSteps.map((step) => step.kind)).toEqual([kind]);
  });

  it.each([
    ["a message a command prints", task("\"echo 'run npx openapi-typescript a.yaml'\"")],
    ["another program's text", `${task('"npx openapi-typescript a.yaml"')}shell = "node -e"\n`],
    ["a Python shebang", task('"""\n#!/usr/bin/env python3\nnpx openapi-typescript a.yaml\n"""')],
    ["a description", '[tasks.a]\ndescription = "npx openapi-typescript a.yaml"\n'],
    ["a comment", '[tasks.a]\n# run = "npx openapi-typescript a.yaml"\n'],
    ["a package with a version", '[tools]\n"npm:openapi-typescript" = "7.13.0"\n'],
    ["a sentence", '[tasks]\na = "openapi-typescript is used by the app"\n'],
    ["the words of one command", '[tasks.a]\ncmd = ["npx", "openapi-typescript", "a", "-it"]\n'],
    ["a list of packages", '[tool]\nnames = ["openapi-typescript", "npx openapi-typescript a"]\n'],
    ["a command in a text", '[a]\nnotes = """\n[tasks.x]\nrun = "npx openapi-typescript a"\n"""\n'],
    ["text after bad syntax", '[tasks.a]\nx = = 1\nrun = "npx openapi-typescript a.yaml"\n'],
  ])("migrateTomlCommands leaves %s", (_, text) => {
    expect(migrated(text)).toEqual({ text, changes: [], manualSteps: [] });
  });

  it("migrateTomlCommands with a template in single quotes of a flag changes nothing", () => {
    const text = task("\"npx openapi-typescript a.yaml -it'{{ x }}'\"");

    expect(migrated(text).text).toBe(text);
  });

  it("migrateTomlCommands reads the values of every kind before a task", () => {
    const values =
      '[a."b.c"]\nn = 1\nd = 1979-05-27 07:32:00Z\nl = [1, [2.5, true], { x = "y" }]\n';
    const text = `${values}[[b]]\n${task('"npx openapi-typescript a.yaml"')}`;

    expect(migrated(text).text).toBe(renamed(text));
  });

  it("migrateTomlCommands with brackets deeper than any file stops and changes nothing", () => {
    const text = `a = ${"[".repeat(5000)}\n${task('"npx openapi-typescript a.yaml"')}`;

    expect(migrated(text).text).toBe(text);
  });
});
