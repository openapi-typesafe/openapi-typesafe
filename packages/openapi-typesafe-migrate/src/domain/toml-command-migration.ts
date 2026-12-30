import { type CommandMigration, textFindings } from "./command-migration.js";
import { filledScript, hostFindings } from "./host-scripts.js";
import { OpenWords } from "./open-words.js";
import { commandLineWords, programName } from "./program-shells.js";
import { isSentenceAboutName } from "./prose-words.js";
import type { ProgramFolders } from "./shell-policy/search-path.js";
import { SHELLS } from "./shell-scripts.js";
import type { EmbeddedScript } from "./source/embedded-script.js";
import type { Span } from "./source/span.js";
import { lineLocator } from "./text-lines.js";
import { type TomlCommand, tomlCommands } from "./toml-commands.js";
import { tomlCharacters } from "./toml-strings.js";
import { appliedFindings } from "./yaml-migration.js";

/**
 * The commands of the tasks of a TOML file (mise, pixi, poe): each is shell text, read by the
 * policy as a CI step is, and edited inside its string. The templates that the runner fills
 * before the shell reads the text (`{{ … }}`, `{% … %}`) are values it does not see. A text for
 * another program (`#!/usr/bin/env python`, `shell = "node -e"`) is no shell text and stays,
 * with its steps.
 */

const SHEBANG = "#!";
const NEWLINE = "\n";
/** The marks of a template (Tera, MiniJinja), each with the one that closes it. */
const TEMPLATE_MARKS: ReadonlyMap<string, string> = new Map([
  ["{{", "}}"],
  ["{%", "%}"],
  ["{#", "#}"],
]);
const MARK_LENGTH = 2;

/** The template places of a text, in order; one that nothing closes is text. */
function templateHoles(text: string): Span[] {
  const holes: Span[] = [];
  const unclosed = new Set<string>();
  for (let at = text.indexOf("{"); at >= 0; at = text.indexOf("{", at)) {
    const mark = text.slice(at, at + MARK_LENGTH);
    const close = TEMPLATE_MARKS.get(mark);
    const end =
      close === undefined || unclosed.has(mark) ? -1 : text.indexOf(close, at + MARK_LENGTH);
    if (end < 0) {
      unclosed.add(mark);
      at += 1;
    } else {
      holes.push({ start: at, end: end + MARK_LENGTH });
      at = end + MARK_LENGTH;
    }
  }
  return holes;
}

/** Whether a shell the tool reads gets the text: by its `shell`, else by its shebang. */
function isShellText({ value, shell }: TomlCommand): boolean {
  const [line = ""] = value.split(NEWLINE, 1);
  const program = line.startsWith(SHEBANG) ? line.slice(SHEBANG.length) : shell;
  return program === undefined || SHELLS.has(programName(commandLineWords(program)));
}

function commandScript(words: OpenWords, { start }: TomlCommand): EmbeddedScript {
  const placed = tomlCharacters(words.source, start);
  return filledScript(words, placed, templateHoles(placed.text));
}

/** Migrate the commands of the tasks of a TOML file (above). */
export function migrateTomlCommands(
  text: string,
  file: string,
  programs: ProgramFolders | undefined,
): CommandMigration {
  const lineOf = lineLocator(text);
  const words = new OpenWords(text);
  const reads = tomlCommands(text)
    .filter((command) => isShellText(command) && !isSentenceAboutName(command.value))
    .map((command) => ({ script: commandScript(words, command), programs }));
  const findings = hostFindings(text, reads, (offset) => `${file}:${lineOf(offset)}`);
  return appliedFindings(text, [textFindings(findings, text)]);
}
