/** The words of the language, which start a statement that is no command. */
export const LANGUAGE_WORDS: ReadonlySet<string> = new Set(
  (
    "begin break catch class continue do dynamicparam else elseif end enum exit filter finally " +
    "for foreach function if in param process return switch throw trap try until using while"
  ).split(" "),
);
/** A function or an alias in the place of a program that runs the generator. */
export const OWN_PROGRAM_RE = new RegExp(
  "\\b(?:function|filter|(?:Set|New)-Alias(?: -Name)?|[sn]al)[ \\t]+(?:global:)?[\"']?" +
    "(?:npx|pnpm|npm|yarn|bunx?|openapi-typescript)\\b",
  "i",
);
/** The commands of PowerShell itself and of its modules, which take a text as a text. */
export const CMDLET_RE = /^(?:[A-Z]\w*|write)-\w+$/;
/** The start of a command: its call sign, or a bare word. */
export const COMMAND_RE = /&|\.(?=[ \t])|[\w~./\\][^\s;|&(){},<>]*/y;
