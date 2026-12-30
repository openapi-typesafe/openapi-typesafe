/**
 * How PowerShell looks a program up (`Get-Command npx`), and where only its success is used.
 */

/** The start of a condition, up to the command that it tests. */
export const TESTED_RE = /if[ \t]*\((?:[ \t(!]|-not\b|\$null[ \t]+-ne\b)*/iy;
/** What drops the result of a command, so that only its success counts. */
export const DROPPED_RE = /\|[ \t]*Out-Null\b/iy;
export const POWERSHELL_LOOKUPS: ReadonlySet<string> = new Set(["get-command", "gcm", "where.exe"]);
