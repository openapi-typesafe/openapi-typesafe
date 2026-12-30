import { describe, expect, it } from "vitest";
import { migrateTomlCommands } from "../../src/domain/toml-command-migration.js";
import { RENAMED_TOML, tomlTask as task } from "../support/toml-command-cases.js";

/** The commands of TOML tasks: what is renamed, what is kept with a step, what is no command. */

const NAME = "openapi-typescript";
const migrated = (text: string) => migrateTomlCommands(text, "mise.toml", undefined);
/** The text with the name and the short old flag renamed. */
const renamed = (text: string): string =>
  text.replaceAll(NAME, "openapi-typesafe").replaceAll(/ -it\b/g, " --immutable");

describe("migrateTomlCommands", () => {
  it.each(RENAMED_TOML)("migrateTomlCommands renames %s", (_, text) => {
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
