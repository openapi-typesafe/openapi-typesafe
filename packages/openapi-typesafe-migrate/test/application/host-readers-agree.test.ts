import { describe, expect, it } from "vitest";
import { createTypescriptStringScanner } from "../../src/adapters/typescript-parser/source-strings.js";
import { HostFiles } from "../../src/application/host-files.js";
import { commentMarkOf } from "../../src/application/project-file-names.js";
import { batchCommands } from "../../src/domain/batch-commands.js";
import type { GraphCall } from "../../src/domain/call-graph/graph-calls.js";
import { namedSegment } from "../../src/domain/call-graph/shell-bodies.js";
import { textLineCalls } from "../../src/domain/call-graph/text-line-calls.js";
import { commandCharacters, type HostCommand } from "../../src/domain/host-words.js";
import { nixCommands } from "../../src/domain/nix-commands.js";
import { powerShellCommands } from "../../src/domain/powershell-commands.js";
import { pythonCommands } from "../../src/domain/python-commands.js";
import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";
import type { PlacedCharacters } from "../../src/domain/source/embedded-script.js";
import { lineLocator } from "../../src/domain/text-lines.js";
import { tomlCommands } from "../../src/domain/toml-commands.js";
import { tomlCharacters } from "../../src/domain/toml-strings.js";
import { KEPT_BATCH, RENAMED_BATCH } from "../support/batch-command-cases.js";
import {
  KEPT_JAVASCRIPT,
  RENAMED_JAVASCRIPT,
  REPORTED_JAVASCRIPT,
} from "../support/javascript-command-cases.js";
import { KEPT_NIX, RENAMED_NIX } from "../support/nix-command-cases.js";
import {
  KEPT_LOOKUPS_POWERSHELL,
  KEPT_POWERSHELL,
  LOOKUP_POWERSHELL,
  RENAMED_POWERSHELL,
} from "../support/powershell-command-cases.js";
import {
  KEPT_LOOKUPS_PYTHON,
  KEPT_PYTHON,
  LOOKUP_PYTHON,
  RENAMED_PYTHON,
} from "../support/python-command-cases.js";
import { RENAMED_TOML } from "../support/toml-command-cases.js";

/**
 * The two readers of a host file held together (docs/architecture/migrate-call-graph.md, "Two
 * readers of a host file"). A command that only the exact reader sees may pass an old flag to a
 * script, and the call graph would say nothing about it.
 */

/** The generator stands for any script: the graph looks for both by the last segment. */
const TARGET = { kind: "segment", segment: "openapi-typescript" } as const;
const UNREAD_SITE = "unread-site";

const scanner = createTypescriptStringScanner();
const placed = (commands: readonly HostCommand[]) => commands.map(commandCharacters);

/** Where the exact reader finds the target in a file: the offset of each word that names it. */
function exactPlaces(commands: readonly PlacedCharacters[]): number[] {
  return commands.flatMap(({ text, offsets }) =>
    findInvocations(text)
      .invocations.flatMap(({ words }) => words)
      .filter(({ value }) => namedSegment(value) === TARGET.segment)
      .map(({ start }) => offsets[start] as number),
  );
}

/** The calls of the target that the call graph finds: in the commands of the file, in its lines. */
function graphCalls(path: string, text: string): GraphCall[] {
  const reading = { path, hasWordLists: true, isShown: true, commentMark: commentMarkOf(path) };
  return [
    ...new HostFiles(undefined, new Set([path])).callsIn(path, text).callsOf(TARGET),
    ...textLineCalls(text, TARGET, reading),
  ];
}

/** Whether a call is at an offset; one the tool did not read has only its line. */
function isAt({ at, span, edge, location }: GraphCall, offset: number, line: string): boolean {
  const isInCommand = span !== undefined && span.start <= offset && offset <= span.end;
  return isInCommand || at === offset || (edge === UNREAD_SITE && location === line);
}

const LANGUAGES = [
  {
    path: "gen.mjs",
    commandsOf: (text: string) => placed(scanner.commands(text, "gen.mjs")),
    cases: [...RENAMED_JAVASCRIPT, ...KEPT_JAVASCRIPT, ...REPORTED_JAVASCRIPT],
  },
  {
    path: "gen.py",
    commandsOf: (text: string) => placed(pythonCommands(text)),
    cases: [...RENAMED_PYTHON, ...KEPT_PYTHON, ...LOOKUP_PYTHON, ...KEPT_LOOKUPS_PYTHON],
  },
  {
    path: "gen.ps1",
    commandsOf: (text: string) => placed(powerShellCommands(text)),
    cases: [
      ...[...RENAMED_POWERSHELL, ...KEPT_POWERSHELL],
      ...[...LOOKUP_POWERSHELL, ...KEPT_LOOKUPS_POWERSHELL],
    ],
  },
  {
    path: "gen.bat",
    commandsOf: (text: string) => placed(batchCommands(text)),
    cases: [...RENAMED_BATCH, ...KEPT_BATCH],
  },
  {
    path: "gen.nix",
    commandsOf: (text: string) => placed(nixCommands(text)),
    cases: [...RENAMED_NIX, ...KEPT_NIX],
  },
  {
    path: "mise.toml",
    commandsOf: (text: string) =>
      tomlCommands(text).map(({ start }) => tomlCharacters(text, start)),
    cases: RENAMED_TOML,
  },
].flatMap(({ path, commandsOf, cases }) =>
  cases.map(([name, text]) => ({ path, name, text, commandsOf })),
);

describe("the reader of edits and the reader of the call graph", () => {
  it.each(LANGUAGES)(
    "the graph finds each command of the exact reader: $path, $name",
    ({ path, text, commandsOf }) => {
      const lineOf = lineLocator(text);

      const calls = graphCalls(path, text);
      const missed = exactPlaces(commandsOf(text)).filter(
        (offset) => !calls.some((call) => isAt(call, offset, `${path}:${lineOf(offset)}`)),
      );

      expect(missed).toEqual([]);
    },
  );

  it.each([...new Set(LANGUAGES.map(({ path }) => path))])(
    "the exact reader finds commands to compare: %s",
    (path) => {
      const places = LANGUAGES.filter((one) => one.path === path).map(({ text, commandsOf }) =>
        exactPlaces(commandsOf(text)),
      );

      expect(places.filter((found) => found.length > 0).length).toBeGreaterThan(1);
    },
  );
});
