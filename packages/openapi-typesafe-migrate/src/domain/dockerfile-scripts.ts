import type { FormInstruction } from "./dockerfile-entrypoints.js";
import { isVariableInstruction } from "./dockerfile-variables.js";
import { commandLineWords, isCommandLineShell } from "./program-shells.js";
import { lexShell } from "./shell-lexer/shell-lexer.js";
import type { Heredoc } from "./shell-parser/shell-ast.js";
import { parseShell } from "./shell-parser/shell-parser.js";
import { type EmbeddedScript, placedScript } from "./source/embedded-script.js";
import type { PlacedText } from "./word-places.js";

/**
 * The front-end of Dockerfiles for ADR-048: the shell text of each instruction in shell form as
 * an embedded script. `RUN`, `CMD` and `ENTRYPOINT` give the rest of the instruction to the
 * shell (`RUN`'s flags are Docker's); a bare `RUN <<EOF` runs the here-document's body as a
 * script. Another instruction (`COPY`, `LABEL`) holds no command, but a word of it may name an
 * old package's file, so its whole text is read in no command's place: its keyword is its
 * program. `SHELL` sets the program of the shell forms that follow it in its stage; a program
 * that is no shell (`python3`) gets them as code of its language, which the tool does not read.
 */

/** A shell-form instruction, and the program other than a shell that runs it, if any. */
export interface ShellFormScript {
  readonly instruction: FormInstruction;
  readonly script: EmbeddedScript;
  readonly program: string | undefined;
}

const COMMAND_INSTRUCTIONS: ReadonlySet<string> = new Set(["RUN", "CMD", "ENTRYPOINT"]);
const SHELL_INSTRUCTION = "SHELL";
const FROM_INSTRUCTION = "FROM";
/** The keyword and, for `RUN`, its flags (`--mount=type=cache,target=/root/.npm`). */
const COMMAND_HEAD_RE = /^[ \t]*\S+(?:[ \t]+--\S+)*[ \t]*/;
const KEYWORD_HEAD_RE = /^[ \t]*\S+[ \t]*/;
const LINE_FEED = "\n";
const SHEBANG = "#!";

/** The part of a placed text from `start` to `end`. */
const slicePlaced = ({ text, offsets }: PlacedText, start: number, end = text.length) => ({
  text: text.slice(start, end),
  offsets: offsets.slice(start, end),
});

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
function bareHeredocBody(rest: PlacedText): PlacedText | undefined {
  const heredoc = bareHeredoc(rest.text);
  if (heredoc === undefined) {
    return undefined;
  }
  // The body starts on the line after `<<EOF`, the first line of a bare one.
  return slicePlaced(rest, rest.text.indexOf(LINE_FEED) + 1, heredoc.body?.end);
}

/** The shell text of an instruction, and whether it is the body of a bare `RUN <<EOF`. */
interface InstructionText {
  readonly text: PlacedText;
  readonly isBare: boolean;
}

/** The shell text of a shell-form instruction: after its keyword, or all of it for another one. */
function shellText({ keyword, text }: FormInstruction): InstructionText {
  if (!COMMAND_INSTRUCTIONS.has(keyword)) {
    return { text, isBare: false };
  }
  const head = (keyword === "RUN" ? COMMAND_HEAD_RE : KEYWORD_HEAD_RE).exec(text.text);
  const rest = slicePlaced(text, head?.[0].length ?? 0);
  const body = keyword === "RUN" ? bareHeredocBody(rest) : undefined;
  return body === undefined ? { text: rest, isBare: false } : { text: body, isBare: true };
}

/**
 * The program that runs a script: Docker runs the body of a bare `RUN <<EOF` with the program
 * its shebang names (`#!/usr/bin/env python3`), else with the stage's shell.
 */
function scriptProgram({ text, isBare }: InstructionText, shell: string | undefined) {
  const firstLine = text.text.split(LINE_FEED, 1)[0]?.trim() ?? "";
  if (!isBare || !firstLine.startsWith(SHEBANG)) {
    return shell;
  }
  const program = firstLine.slice(SHEBANG.length).trim();
  return isCommandLineShell(commandLineWords(program)) ? undefined : program;
}

/** The words of a `SHELL` instruction's exec form, or undefined without one. */
const shellWords = ({ form }: FormInstruction): string[] | undefined =>
  form?.words.map((word) => word.value);

/**
 * The program other than a shell that runs the shell forms of each instruction: what the last
 * `SHELL` of its stage sets, when that is no shell. A stage starts with the default shell.
 */
function shellPrograms(instructions: readonly FormInstruction[]): (string | undefined)[] {
  let program: string | undefined;
  return instructions.map((instruction) => {
    if (instruction.keyword === FROM_INSTRUCTION && !instruction.isTriggered) {
      program = undefined;
    } else if (instruction.keyword === SHELL_INSTRUCTION && !instruction.isTriggered) {
      const words = shellWords(instruction);
      program = words === undefined || isCommandLineShell(words) ? undefined : words.join(" ");
    }
    return program;
  });
}

/** Whether an instruction runs or holds shell text: in shell form, set by no shell nor Docker. */
const isShellForm = ({ keyword, form }: FormInstruction): boolean =>
  form === undefined && keyword !== SHELL_INSTRUCTION && !isVariableInstruction(keyword);

/** The scripts of the shell-form instructions of a Dockerfile whose text is `source`. */
export function shellFormScripts(
  source: string,
  instructions: readonly FormInstruction[],
): ShellFormScript[] {
  const programs = shellPrograms(instructions);
  return instructions.flatMap((instruction, index) => {
    if (!isShellForm(instruction)) {
      return [];
    }
    const text = shellText(instruction);
    const shell = COMMAND_INSTRUCTIONS.has(instruction.keyword) ? programs[index] : undefined;
    const script = placedScript(source, text.text, "whole");
    return [{ instruction, script, program: scriptProgram(text, shell) }];
  });
}
