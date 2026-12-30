import type { ProgramCase } from "./javascript-command-cases.js";

/** TOML files whose tasks start the generator. */

/** A task of mise that runs a TOML value. */
export const tomlTask = (value: string): string => `[tasks.gen]\nrun = ${value}\n`;

/** Commands that are renamed, with their flags. */
export const RENAMED_TOML: readonly ProgramCase[] = [
  ["a line", tomlTask('"npx openapi-typescript a.yaml -o b.ts -it"')],
  [
    "a list of commands",
    tomlTask('[\n  "echo a", # x\n  "cd web && npx openapi-typescript a.yaml",\n]'),
  ],
  ["a literal string", tomlTask("'npx openapi-typescript \"a b.yaml\" -it'")],
  ["escaped quotes", tomlTask('"npx openapi-typescript \\"a b.yaml\\" -it"')],
  ["a multi-line string", tomlTask('"""\nset -e\nnpx openapi-typescript \\\n  a.yaml -it\n"""')],
  ["a joined line of the shell", tomlTask("'''\nnpx openapi-typescript \\\n  a.yaml -it\n'''")],
  ["an expansion of the shell", tomlTask("'''\nnpx openapi-typescript \"$SPEC\" -o b.ts\n'''")],
  ["a template as the spec", tomlTask('"npx openapi-typescript {{config_root}}/a.yaml -o b.ts"')],
  ["a template as a value", tomlTask('"npx openapi-typescript a.yaml -o {{ out }}/b.ts"')],
  ["a nested shell", tomlTask('"bash -c \\"npx openapi-typescript a.yaml -it\\""')],
  ["a shell beside it", `${tomlTask('"npx openapi-typescript a.yaml"')}shell = "bash -euc"\n`],
  ["a shell shebang", tomlTask('"""\n#!/usr/bin/env bash\nnpx openapi-typescript a.yaml\n"""')],
  ["an entry of tasks", '[tool.pixi.tasks]\ngen = "npx openapi-typescript a.yaml -it"\n'],
  ["an inline task", '[tasks]\ngen = { cmd = "npx openapi-typescript a.yaml", cwd = "x" }\n'],
  ["dotted keys", 'tasks.gen.run = "npx openapi-typescript a.yaml -it"\n'],
  ["a folder of npm", tomlTask('"npx --prefix web openapi-typescript a.yaml"')],
];
