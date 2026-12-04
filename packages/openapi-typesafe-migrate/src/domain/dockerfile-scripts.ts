import type { FormInstruction } from "./dockerfile-entrypoints.js";
import { isVariableInstruction } from "./dockerfile-variables.js";
import { type EmbeddedScript, placedScript } from "./source/embedded-script.js";
import { isCommandLineShell } from "./step-shells.js";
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
/** A bare here-document: `<<EOF`, `<<-"EOF"`, and nothing else on its line. */
const BARE_HEREDOC_RE = /^<<-?[ \t]*(["']?)([^\s"'<>|&;()]+)\1[ \t]*\r?\n/;
const LINE_FEED = "\n";
const CARRIAGE_RETURN_RE = /\r$/;
/** The tabs that `<<-` takes off the start of each line, the delimiter's too. */
const LEADING_TABS_RE = /^\t+/;

/** The part of a placed text from `start` to `end`. */
const slicePlaced = ({ text, offsets }: PlacedText, start: number, end = text.length) => ({
  text: text.slice(start, end),
  offsets: offsets.slice(start, end),
});

/**
 * The body of a bare here-document that starts `rest`: the lines after its first line up to
 * the line that is its delimiter (with its tabs under `<<-`), or undefined when it is no bare one.
 */
function bareHeredocBody(rest: PlacedText): PlacedText | undefined {
  const match = BARE_HEREDOC_RE.exec(rest.text);
  if (match === null) {
    return undefined;
  }
  const delimiter = match[2] as string;
  const bodyStart = match[0].length;
  let end = bodyStart;
  while (end < rest.text.length) {
    const lineEnd = rest.text.indexOf(LINE_FEED, end);
    const stop = lineEnd === -1 ? rest.text.length : lineEnd;
    const line = rest.text
      .slice(end, stop)
      .replace(CARRIAGE_RETURN_RE, "")
      .replace(LEADING_TABS_RE, "");
    if (line === delimiter) {
      break;
    }
    end = stop + 1;
  }
  return slicePlaced(rest, bodyStart, Math.min(end, rest.text.length));
}

/** The shell text of a shell-form instruction: after its keyword, or all of it for another one. */
function shellText({ keyword, text }: FormInstruction): PlacedText {
  if (!COMMAND_INSTRUCTIONS.has(keyword)) {
    return text;
  }
  const head = (keyword === "RUN" ? COMMAND_HEAD_RE : KEYWORD_HEAD_RE).exec(text.text);
  const rest = slicePlaced(text, head?.[0].length ?? 0);
  return keyword === "RUN" ? (bareHeredocBody(rest) ?? rest) : rest;
}

/** The program of a `SHELL` instruction's exec form, or undefined without one. */
const shellProgram = ({ form }: FormInstruction): string | undefined =>
  form?.words.map((word) => word.value).join(" ");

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
      const shell = shellProgram(instruction);
      program = shell === undefined || isCommandLineShell(shell) ? undefined : shell;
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
  return instructions.flatMap((instruction, index) =>
    isShellForm(instruction)
      ? [
          {
            instruction,
            script: placedScript(source, shellText(instruction), "whole"),
            program: COMMAND_INSTRUCTIONS.has(instruction.keyword) ? programs[index] : undefined,
          },
        ]
      : [],
  );
}
