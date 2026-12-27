import type { Finding, Locate } from "../argument-findings.js";
import type { Change } from "../migration-findings.js";
import { GENERATOR_COMMAND, MIGRATED_GENERATOR_COMMAND } from "../package-names.js";
import { programPath } from "../program-paths.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import { sourceSpan } from "../source/source-map.js";
import { spanLength } from "../source/span.js";
import { type Decision, decide, type PolicyWord } from "./decide.js";
import { decisionFinding } from "./decision-findings.js";
import type { IsWrittenAsIs } from "./proven-rename.js";
import { hasExpansion, lastSegment, wordPieces } from "./word-pieces.js";

/**
 * File tests (ADR-048, round 29): `test`, `[` and `[[` with a file operator are a known program
 * whose operand is a plain path. Where that path is one of the generator's installed files that
 * the new package publishes too (its bin, its folder, its package.json, its CLI file), the
 * operand is renamed by the path rule of a program, so the test checks the file the renamed run
 * needs. Any other operand that names the old package keeps its name with a step.
 */

const TEST_PROGRAMS: ReadonlySet<string> = new Set(["test", "[", "[["]);
/** The unary operators that test a file: exists, regular, runnable, folder, not empty, link. */
const FILE_OPERATORS: ReadonlySet<string> = new Set(["-e", "-f", "-x", "-d", "-s", "-r", "-L"]);
const PATH_SEPARATOR = "/";
const PACKAGE_FOLDER = `node_modules/${GENERATOR_COMMAND}`;
/**
 * What follows the old package's folder in a path whose file the new package publishes under
 * the same name (packages/openapi-typesafe/package.json `bin` and `files`): the folder itself,
 * its manifest, and the CLI that its bin runs. The old package's other files have no counterpart.
 */
const PUBLISHED_COUNTERPARTS: ReadonlySet<string> = new Set([
  ...["", PATH_SEPARATOR, "/package.json", "/bin", "/bin/", "/bin/cli.js"],
]);
const QUOTES: ReadonlySet<string> = new Set(["'", '"']);
const OLD_NAME: Decision = { kind: "step", step: "old-name-in-command" };
const OLD_PACKAGE_FILE: Decision = { kind: "step", step: "old-package-file" };

/** The words of a command that a file operator tests, when its program is a test. */
export function fileTestOperands(words: ShellCommand, program: number): ReadonlySet<ShellWord> {
  if (!TEST_PROGRAMS.has(words[program]?.value ?? "")) {
    return new Set();
  }
  const isTested = (index: number) =>
    index > program + 1 && FILE_OPERATORS.has(words[index - 1]?.value ?? "");
  return new Set(words.filter((_, index) => isTested(index)));
}

/**
 * The rename of the old package's name in its folder, at `at` of the path, when the Source
 * writes it in one piece and only quotes stand between it and the counterpart that follows.
 */
function renameFolderName(policy: PolicyWord, rest: string): Decision | undefined {
  const { script, lexed } = policy;
  const raw = script.text.slice(lexed.span.start, lexed.span.end);
  const at = raw.lastIndexOf(PACKAGE_FOLDER);
  const tail = [...raw.slice(at + PACKAGE_FOLDER.length)].filter((char) => !QUOTES.has(char));
  if (at === -1 || tail.join("") !== rest) {
    return undefined;
  }
  const start = lexed.span.start + at + PACKAGE_FOLDER.length - GENERATOR_COMMAND.length;
  const span = sourceSpan(script.map, { start, end: start + GENERATOR_COMMAND.length });
  const isAsWritten = span !== undefined && spanLength(span) === GENERATOR_COMMAND.length;
  return isAsWritten ? { kind: "rename", span } : undefined;
}

/**
 * The decision on the operand of a file test: a path into the old package's folder is renamed
 * where the new package publishes its file, a path that ends in the bin is decided as a program
 * path, and every other word as an argument (a step where it names an old package).
 */
export function decideFileTest(policy: PolicyWord): Decision {
  const pieces = wordPieces(policy.script.text, policy.lexed.parts);
  const { path } = programPath(policy.word, policy.script.isWindowsShell === true);
  if (hasExpansion(lastSegment(pieces)) || !path.includes(PATH_SEPARATOR)) {
    return decide(policy, "argument");
  }
  const folder = path.lastIndexOf(PACKAGE_FOLDER);
  if (folder === -1) {
    const asProgram = decide(policy, "program");
    return asProgram.kind === "ignore" ? decide(policy, "argument") : asProgram;
  }
  const rest = path.slice(folder + PACKAGE_FOLDER.length);
  return PUBLISHED_COUNTERPARTS.has(rest)
    ? (renameFolderName(policy, rest) ?? OLD_NAME)
    : OLD_PACKAGE_FILE;
}

/**
 * The finding of a file test's operand: its rename, where the Source writes the name as it is
 * (`isWrittenAsIs`, none where the text is pasted from elsewhere), else what the decision gives.
 */
export function fileTestFinding(
  policy: PolicyWord,
  locate: Locate,
  isWrittenAsIs: IsWrittenAsIs | undefined,
): Finding[] {
  const decision = decideFileTest(policy);
  const { word } = policy;
  if (decision.kind !== "rename" || isWrittenAsIs?.(decision.span) !== true) {
    return decisionFinding(decision, word, locate);
  }
  const location = locate(word.start);
  const change: Change = {
    kind: "package-name-renamed",
    location,
    from: GENERATOR_COMMAND,
    to: MIGRATED_GENERATOR_COMMAND,
  };
  const edit = { ...decision.span, text: MIGRATED_GENERATOR_COMMAND };
  return [{ offset: word.start, edit, change }];
}
