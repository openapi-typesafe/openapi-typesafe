import { type FormInstruction, fromParts } from "./dockerfile-entrypoints.js";
import { isVariableInstruction } from "./dockerfile-variables.js";
import { commandLineWords, isCommandLineShell } from "./program-shells.js";
import { lexShell } from "./shell-lexer/shell-lexer.js";
import type { Heredoc } from "./shell-parser/shell-ast.js";
import { parseShell } from "./shell-parser/shell-parser.js";
import {
  type EmbeddedScript,
  type PlacedCharacters,
  placedScript,
  sliceCharacters,
} from "./source/embedded-script.js";
import { isWindowsShellProgram } from "./windows-shells.js";

/**
 * The front-end of Dockerfiles for ADR-048: the shell text of each instruction in shell form as
 * an embedded script. `RUN`, `CMD` and `ENTRYPOINT` give the rest of the instruction to the
 * shell (`RUN`'s flags are Docker's); a bare `RUN <<EOF` runs the here-document's body as a
 * script. Another instruction (`COPY`, `WORKDIR`) holds no command, but a word of it may name an
 * old package's file, so its whole text is read in no command's place: its keyword is its
 * program. `SHELL` sets the program of the shell forms that follow it in its stage; a program
 * that is no shell (`python3`) gets them as code of its language, which the tool does not read,
 * and cmd.exe or PowerShell (`SHELL ["pwsh", "-c"]`) reads them with its own quotes and paths,
 * by the rule of the CI front-ends (windows-shells.ts).
 */

/** A shell-form instruction, and the program other than a shell that runs it, if any. */
export interface ShellFormScript {
  readonly instruction: FormInstruction;
  readonly script: EmbeddedScript;
  readonly program: string | undefined;
  /** Whether cmd.exe or PowerShell runs it, as the last `SHELL` of its stage sets. */
  readonly isWindowsShell: boolean;
}

/** The shell of a stage, as its last `SHELL` sets it: another program, or a Windows shell. */
interface StageShell {
  readonly program: string | undefined;
  readonly isWindowsShell: boolean;
}

const DEFAULT_SHELL: StageShell = { program: undefined, isWindowsShell: false };

const COMMAND_INSTRUCTIONS: ReadonlySet<string> = new Set(["RUN", "CMD", "ENTRYPOINT"]);
const SHELL_INSTRUCTION = "SHELL";
const FROM_INSTRUCTION = "FROM";
/** The keyword and, for `RUN`, its flags (`--mount=type=cache,target=/root/.npm`). */
const COMMAND_HEAD_RE = /^[ \t]*\S+(?:[ \t]+--\S+)*[ \t]*/;
const KEYWORD_HEAD_RE = /^[ \t]*\S+[ \t]*/;
const LINE_FEED = "\n";
const SHEBANG = "#!";

/**
 * The here-document of a bare `RUN <<EOF`: a script whose only command is a redirection that
 * opens one, with nothing else on its line (`RUN <<EOF bash` gives the body to `bash`).
 */
function bareHeredoc(text: string): Heredoc | undefined {
  const { body } = parseShell(text, lexShell({ text }).tokens);
  const [list] = body;
  const command = list?.pipelines.length === 1 ? list.pipelines[0]?.commands : undefined;
  const [simple] = body.length === 1 && command?.length === 1 ? command : [];
  const isBare = simple?.kind === "simple" && simple.words.length === 0;
  return isBare && simple.redirects.length === 1 ? simple.redirects[0]?.heredoc : undefined;
}

/**
 * The body of a bare here-document that starts `rest`, as the lexer finds it (to the end of
 * the text when no delimiter line closes it), or undefined when it is no bare one.
 */
function bareHeredocBody(rest: PlacedCharacters): PlacedCharacters | undefined {
  const heredoc = bareHeredoc(rest.text);
  if (heredoc === undefined) {
    return undefined;
  }
  // The body starts on the line after `<<EOF`, the first line of a bare one.
  return sliceCharacters(rest, rest.text.indexOf(LINE_FEED) + 1, heredoc.body?.end);
}

/** The shell text of an instruction, and whether it is the body of a bare `RUN <<EOF`. */
interface InstructionText {
  readonly text: PlacedCharacters;
  readonly isBare: boolean;
}

/** The shell text of a shell-form instruction: after its keyword, or all of it for another one. */
function shellText({ keyword, text }: FormInstruction): InstructionText {
  if (!COMMAND_INSTRUCTIONS.has(keyword)) {
    return { text, isBare: false };
  }
  const head = (keyword === "RUN" ? COMMAND_HEAD_RE : KEYWORD_HEAD_RE).exec(text.text);
  const rest = sliceCharacters(text, head?.[0].length ?? 0);
  const body = keyword === "RUN" ? bareHeredocBody(rest) : undefined;
  return body === undefined ? { text: rest, isBare: false } : { text: body, isBare: true };
}

/** The shebang line of the body of a bare `RUN <<EOF`, if it has one. */
function shebangOf({ text, isBare }: InstructionText): string | undefined {
  const firstLine = text.text.split(LINE_FEED, 1)[0]?.trim() ?? "";
  return isBare && firstLine.startsWith(SHEBANG) ? firstLine : undefined;
}

/**
 * The program that runs a script: Docker runs the body of a bare `RUN <<EOF` with the program
 * its shebang names (`#!/usr/bin/env python3`), else with the stage's shell.
 */
function scriptProgram(text: InstructionText, shell: string | undefined) {
  const shebang = shebangOf(text);
  if (shebang === undefined) {
    return shell;
  }
  const program = shebang.slice(SHEBANG.length).trim();
  return isCommandLineShell(commandLineWords(program)) ? undefined : program;
}

/** The words of a `SHELL` instruction's exec form, or undefined without one. */
const shellWords = ({ form }: FormInstruction): string[] | undefined =>
  form?.words.map((word) => word.value);

/** The shell that a `SHELL` instruction's words set. */
function shellOf(words: readonly string[] | undefined): StageShell {
  if (words === undefined) {
    return DEFAULT_SHELL;
  }
  const program = isCommandLineShell(words) ? undefined : words.join(" ");
  return { program, isWindowsShell: isWindowsShellProgram(words) };
}

/**
 * The shell that runs the shell forms of each instruction: what the last `SHELL` of its stage
 * sets. A stage starts with the default shell, or with the shell of the stage of the file that
 * its `FROM` names (`FROM base`, `FROM 0`), as that stage ends: the image keeps it.
 */
function stageShells(instructions: readonly FormInstruction[]): StageShell[] {
  const ends = new Map<string, StageShell>();
  let stage: { readonly names: string[] } = { names: [] };
  let shell = DEFAULT_SHELL;
  let count = 0;
  return instructions.map((instruction) => {
    if (instruction.keyword === FROM_INSTRUCTION && !instruction.isTriggered) {
      const { image, name } = fromParts(instruction.text.text);
      shell = ends.get(image.toLowerCase()) ?? DEFAULT_SHELL;
      // The first stage of a name wins, as Docker resolves it.
      const names = [String(count), ...(name === undefined || ends.has(name) ? [] : [name])];
      stage = { names };
      count += 1;
    } else if (instruction.keyword === SHELL_INSTRUCTION && !instruction.isTriggered) {
      shell = shellOf(shellWords(instruction));
    }
    for (const name of stage.names) {
      ends.set(name, shell);
    }
    return shell;
  });
}

/**
 * The instructions that hold metadata only (round 20): Docker stores a `LABEL` value or the
 * `MAINTAINER` text with the image, and never runs or reads a file by it.
 */
const METADATA_INSTRUCTIONS: ReadonlySet<string> = new Set(["LABEL", "MAINTAINER"]);

/** Whether an instruction runs or holds shell text: in shell form, set by no shell nor Docker. */
const isShellForm = ({ keyword, form }: FormInstruction): boolean =>
  form === undefined &&
  keyword !== SHELL_INSTRUCTION &&
  !isVariableInstruction(keyword) &&
  !METADATA_INSTRUCTIONS.has(keyword);

/** The scripts of the shell-form instructions of a Dockerfile whose text is `source`. */
export function shellFormScripts(
  source: string,
  instructions: readonly FormInstruction[],
): ShellFormScript[] {
  const shells = stageShells(instructions);
  return instructions.flatMap((instruction, index) => {
    if (!isShellForm(instruction)) {
      return [];
    }
    const text = shellText(instruction);
    const isCommand = COMMAND_INSTRUCTIONS.has(instruction.keyword);
    const shell = isCommand ? (shells[index] ?? DEFAULT_SHELL) : DEFAULT_SHELL;
    const script = placedScript(source, text.text, "whole");
    const program = scriptProgram(text, shell.program);
    // A bare `RUN <<EOF` with a shebang runs its own program, not the stage's shell.
    const isWindowsShell = shell.isWindowsShell && shebangOf(text) === undefined;
    return [{ instruction, script, program, isWindowsShell }];
  });
}
