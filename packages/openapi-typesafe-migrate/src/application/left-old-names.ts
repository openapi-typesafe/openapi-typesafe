import {
  type CommandText,
  dockerfileCommandTexts,
  justfileRecipeTexts,
  makefileRecipeTexts,
} from "../domain/file-command-texts.js";
import type { FileMigration, ManualStep } from "../domain/migration-findings.js";
import { GENERATOR_COMMAND } from "../domain/package-names.js";
import { lexShell } from "../domain/shell-lexer/shell-lexer.js";
import type { ShellTextKind } from "./file-migrations.js";
import { isRunConfig } from "./run-config-files.js";

/**
 * The class guard for an old generator name left without a word (ADR-048, twenty-first review,
 * narrowed in round 20). The migration removes openapi-typescript, so a command that still names
 * it after the run may run a program that is no longer installed. Only a name in a command
 * position counts, never prose, a comment, a URL or a data key:
 * - a file the tool reads as shell text (a script, a Makefile's or a justfile's recipes, a
 *   Dockerfile's instructions): a word of that text, as the shared lexer reads it (the readers
 *   of config files give a step for every command string they read that names it);
 * - a file the tool does not read: only one whose role is to run commands (run-config-files.ts),
 *   outside its comment lines and URLs.
 * Each such file whose migration gives no step of its own gets one step at the first such line.
 */

/**
 * The old generator's name as a whole word: at the start of a line or after a blank, a quote, a
 * path, list or brace separator, an expansion's closing brace (`npx${SEP}openapi-typescript`) or
 * an operator, and not part of another name (`openapi-typescript-x`). An escape before it
 * (`"npx\topenapi-typescript"` in a JSON string, `$'…\t…'`) may be a blank where the text is
 * read, so it starts a word too.
 */
const OLD_NAME_RE = /(?:^|(?<=[\s"'`=,;:|&({}/@])|(?<=\\[tnrv]))openapi-typescript(?![\w-])/m;
/** A comment line of a run config (`#`, `//`); a shebang is no comment. */
const COMMENT_LINE_RE = /^\s*(?:#(?!!)|\/\/)/;
const NEWLINE = "\n";
/** A URL's mark: a blank-separated piece with it is a link to the package's page, no command. */
const URL_MARK = "://";
/** Runs of blanks, kept as pieces of their own when a text is split at them. */
const BLANKS_RE = /(\s+)/;

/** Whether a piece of text names the old generator outside its URLs. */
const namesOldName = (text: string): boolean =>
  OLD_NAME_RE.test(
    text
      .split(BLANKS_RE)
      .map((piece) => (piece.includes(URL_MARK) ? "" : piece))
      .join(""),
  );

/** The 1-based line of an offset. */
const lineOf = (text: string, offset: number): number =>
  text.slice(0, offset).split(NEWLINE).length;

/**
 * The first line of a shell text with a word that names the old generator, as the shared lexer
 * reads its words: those of its commands and of their redirections, and its here-documents,
 * which a command may read and run (`read -a A <<< "npx,openapi-typescript"; "${A[@]}"`).
 * Comments are no tokens.
 */
function shellWordOffset({ offset, text }: CommandText): number | undefined {
  const named = lexShell({ text }).tokens.find(
    ({ kind, span }) => kind !== "operator" && namesOldName(text.slice(span.start, span.end)),
  );
  return named === undefined ? undefined : offset + named.span.start;
}

/** The shell texts of a file of a kind: a script whole, the recipes and instructions of others. */
const SHELL_TEXTS: Readonly<Record<ShellTextKind, (text: string) => CommandText[]>> = {
  script: (text) => [{ offset: 0, text }],
  makefile: makefileRecipeTexts,
  justfile: justfileRecipeTexts,
  dockerfile: dockerfileCommandTexts,
};

/** The first line of a file's shell texts with a word that names the old generator (above). */
function shellWordLine(text: string, kind: ShellTextKind): number | undefined {
  const offsets = SHELL_TEXTS[kind](text).map(shellWordOffset);
  const first = offsets.find((offset) => offset !== undefined);
  return first === undefined ? undefined : lineOf(text, first);
}

/** The first line of a run config that names the old generator outside comments and URLs. */
function runConfigLine(text: string): number | undefined {
  const lines = text.split(NEWLINE);
  const index = lines.findIndex((line) => !COMMENT_LINE_RE.test(line) && namesOldName(line));
  return index === -1 ? undefined : index + 1;
}

/** The step at a line of a file that still names the old generator, or none. */
function leftNameSteps(path: string, line: number | undefined): ManualStep[] {
  const location = `${path}:${line}`;
  return line === undefined ? [] : [{ kind: "old-name-left", location, word: GENERATOR_COMMAND }];
}

/**
 * A file's migration with the step for an old name it leaves without a step of its own: only
 * the words of the shell texts of a file of `kind` are read here (above).
 */
export function withLeftNameStep(
  path: string,
  migration: FileMigration,
  kind: ShellTextKind | undefined,
): FileMigration {
  if (migration.manualSteps.length > 0 || kind === undefined) {
    return migration;
  }
  return { ...migration, manualSteps: leftNameSteps(path, shellWordLine(migration.text, kind)) };
}

/** The steps for a file the migration does not read: only a run config gets one (above). */
export const unreadFileSteps = (path: string, text: string): ManualStep[] =>
  isRunConfig(path, text) ? leftNameSteps(path, runConfigLine(text)) : [];
