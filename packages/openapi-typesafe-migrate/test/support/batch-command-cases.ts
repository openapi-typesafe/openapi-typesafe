import type { KeptCase, ProgramCase } from "./javascript-command-cases.js";

/** Batch files that start the generator, with the same file after the migration. */

const GEN = "npx openapi-typescript";

/** Commands that are renamed, with their flags. */
export const RENAMED_BATCH: readonly ProgramCase[] = [
  ["a line", `${GEN} a.yaml -o b.ts -it\n`],
  ["a called program", `@echo off\r\ncd web\r\n@call npx --yes openapi-typescript a.yaml -it\r\n`],
  ["paths with backslashes", `${GEN} "..\\a b\\c.yaml" -o "src\\b.ts" -it\n`],
  ["variables", `${GEN} %SPEC% -o "%~dp0b.ts" -it\n`],
  ["a delayed variable", `${GEN} !SPEC! -o %1 -it\n`],
  ["a joined line", `npx ^\r\n  openapi-typescript a.yaml ^\r\n  -it\r\n`],
  ["a later command", `cd web && ${GEN} a.yaml -it > out.txt 2>&1 || exit /b 1\n`],
  ["an apostrophe", `${GEN} it's.yaml -it\n`],
  ["an escaped sign", `${GEN} http://x/?a=1^&b=2 -it\n`],
  ["a word that is joined", `${GEN} a.^\r\nyaml -it\r\n`],
  ["a digit before a redirection", `${GEN} a.yaml -it -o x2>log.txt\n`],
  ["a line of a block", `if exist a.yaml (\r\n  ${GEN} a.yaml -it\r\n)\r\n`],
  ["a lookup", `where /q openapi-typescript && ${GEN} a.yaml -it\n`],
];

/** Commands whose name stays with a step that names what blocks it. */
export const KEPT_BATCH: readonly KeptCase[] = [
  ["the one variable", `${GEN} %ARGS%\n`, "%ARGS%"],
  ["a variable of several words", `set ARGS=a.yaml -it\r\n${GEN} %ARGS% -o b.ts\r\n`, "%ARGS%"],
  ["an empty word", `@echo off\n${GEN} a ""\n`, '""'],
  ["every argument in quotes", `${GEN} a.yaml "%*"\n`, '"%*"'],
  ["every argument", `${GEN} a.yaml %*\n`, "%*"],
  ["a needless sign at the end", `${GEN} a.yaml -o b.ts ;\n`, ";"],
  ["a variable at a flag place", `${GEN} a.yaml %FLAGS%\n`, "%FLAGS%"],
];

/** Texts that are not read as a command for sure: they never change. */
export const UNCHANGED_BATCH: readonly ProgramCase[] = [
  ["a message", `echo Run ${GEN} a.yaml -it\n`],
  ["a remark", `rem ${GEN} a.yaml -it\n:: ${GEN} a.yaml -it\n`],
  ["a remark with a separator", `rem x && ${GEN} a.yaml -it\n`],
  ["a remark after a command", `cd web & rem x && ${GEN} a.yaml -it\n`],
  ["a lookup alone", "where openapi-typescript\n"],
  ["a remark that goes on", `rem x ^\r\n${GEN} a.yaml -it\r\n`],
  ["a value", `set "GEN=${GEN} a.yaml -it"\n`],
  ["a condition", `if exist a.yaml ${GEN} a.yaml -it\n`],
  ["a line that a bracket ends", `(${GEN} a.yaml -it)\n`],
  ["an open quote", `${GEN} "a.yaml -it\n`],
  ["a lone percent sign", `${GEN} 100% -it\n`],
  ["a version", `npx openapi-typescript@7 a.yaml -it\n`],
];
