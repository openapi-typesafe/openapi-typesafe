import type { KeptCase, ProgramCase } from "./javascript-command-cases.js";

/** Scripts of PowerShell that start the generator, and texts beside them that start nothing. */

const DOLLAR = "$";
const GEN = "npx openapi-typescript";
const VALUES = `${DOLLAR}spec = "a b.yaml"\n${DOLLAR}out = 'b.ts'\n`;

/** Commands that are renamed, with their flags; pwsh runs each before and after. */
export const RENAMED_POWERSHELL: readonly ProgramCase[] = [
  ["a line", `${GEN} a.yaml -o b.ts -it\n`],
  ["a call sign", `& npx --yes openapi-typescript a.yaml -it\n`],
  ["variables", `${VALUES}${GEN} ${DOLLAR}spec -o "${DOLLAR}out" -it\n`],
  [
    "parameters with values",
    `Param(\n  [string]${DOLLAR}Spec = "a.yaml",\n  [string]${DOLLAR}Out = "b.ts"\n)\n${GEN} ${DOLLAR}Spec -o ${DOLLAR}Out -it\n`,
  ],
  ["a member and a bracket", `${VALUES}${GEN} ${DOLLAR}spec.Length -o (Join-Path "x" "y") -it\n`],
  ["a path of a variable", `${VALUES}${GEN} x/${DOLLAR}out -o "${DOLLAR}(1 + 1)/b.ts" -it\n`],
  ["a joined line", `npx \`\n  openapi-typescript a.yaml \`\n  -it\n`],
  ["a string with a quote", `${GEN} 'it''s.yaml' -o "a \`${DOLLAR}b.ts" -it\n`],
  ["a name in quotes", `npx "openapi-typescript" a.yaml '-it'\n`],
  ["a block", `try { ${GEN} a.yaml -it } finally { Write-Host "x" }\n`],
  ["a condition", `if (${DOLLAR}true) {\n  ${GEN} a.yaml -it; Write-Host 'x'\n}\n`],
  [
    "a block given to a function",
    `function Step(${DOLLAR}name, ${DOLLAR}body) { & ${DOLLAR}body }\nStep 'x' { ${GEN} a.yaml -it }\n`,
  ],
  ["a value", `${DOLLAR}x = ${GEN} a.yaml -it\n`],
  ["a redirection", `${GEN} a.yaml -it 2>&1 | Out-Null\n`],
  ["a redirection to a file", `${GEN} a.yaml -it > x.txt\n`],
  ["a later command", `Write-Host "a" && ${GEN} a.yaml -it\n`],
  ["a scoped package before it", `pnpm --filter @a/b exec openapi-typescript a.yaml -it\n`],
  ["a here string before it", `${DOLLAR}x = @"\nit's {\n"@\n${GEN} a.yaml -it\n`],
  ["comments", `<# it's { #>\n# don't (\n${GEN} a.yaml -it # it's\n`],
  ["Windows line ends", `${GEN} \`\r\n  a.yaml -it\r\n`],
];

const RUN = "{ openapi-typescript a.yaml -it }";

/** Lookups that guard a run: pwsh finds the one generator that is installed before and after. */
export const LOOKUP_POWERSHELL: readonly ProgramCase[] = [
  ["a condition", `if (Get-Command "openapi-typescript" -ErrorAction SilentlyContinue) ${RUN}\n`],
  ["a bare name", `if (gcm openapi-typescript -EA SilentlyContinue) ${RUN}\n`],
  [
    "a named option",
    `if (Get-Command -ErrorAction SilentlyContinue -Name 'openapi-typescript') ${RUN}\n`,
  ],
  [
    "a condition with not",
    `if (-not (Get-Command openapi-typescript -EA Ignore)) { exit 0 }\nopenapi-typescript a.yaml -it\n`,
  ],
  ["a comparison", `if (${DOLLAR}null -ne (Get-Command openapi-typescript -EA Ignore)) ${RUN}\n`],
  [
    "a later condition",
    `if (${DOLLAR}false) { exit 0 } elseif (Get-Command openapi-typescript -EA Ignore) ${RUN}\n`,
  ],
  [
    "a cast to yes or no",
    `${DOLLAR}has = [bool](Get-Command openapi-typescript -EA Ignore)\nif (${DOLLAR}has) ${RUN}\n`,
  ],
  [
    "a variable that conditions read",
    `${DOLLAR}tool = Get-Command openapi-typescript -EA Ignore; if (-not ${DOLLAR}tool) { exit 1 }\nopenapi-typescript a.yaml -it\n`,
  ],
  [
    "a result given to null",
    `try { ${DOLLAR}null = Get-Command openapi-typescript -ErrorAction Stop } catch { exit 1 }\nopenapi-typescript a.yaml -it\n`,
  ],
  [
    "a comparison that is equal",
    `if (${DOLLAR}null -eq (Get-Command openapi-typescript -ea 0)) { exit 1 }\nopenapi-typescript a.yaml -it\n`,
  ],
  ["a kind of command", `if (Get-Command openapi-typescript -CommandType Application) ${RUN}\n`],
  [
    "a dropped result",
    `try { Get-Command openapi-typescript -ErrorAction Stop | Out-Null } catch { exit 0 }\nopenapi-typescript a.yaml -it\n`,
  ],
];

/** Lookups that keep the old name with a step beside a run that is renamed. */
export const KEPT_LOOKUPS_POWERSHELL: readonly ProgramCase[] = [
  ["several names", "if (Get-Command npx, openapi-typescript) { }"],
  ["a wildcard", 'if (Get-Command "openapi-typescript*") { }'],
  ["a result that may be run", `${DOLLAR}tool = Get-Command "openapi-typescript"`],
  [
    "a variable that is run",
    `${DOLLAR}tool = gcm openapi-typescript; if (${DOLLAR}tool) { & ${DOLLAR}tool a.yaml }`,
  ],
  ["a path that is run", `${DOLLAR}p = which openapi-typescript; & ${DOLLAR}p a.yaml -it`],
  ["a result that is run", '& (Get-Command "openapi-typescript") a.yaml -it'],
];

/** Commands whose name stays with a step that names what blocks it. */
export const KEPT_POWERSHELL: readonly KeptCase[] = [
  ["an empty word", `Set-Location web\n${GEN} a ""\n`, '""'],
  ["a splat", `${GEN} a.yaml @flags\n`, "@flags"],
  ["a variable at a flag place", `${GEN} a.yaml ${DOLLAR}flags\n`, `${DOLLAR}flags`],
  ["the arguments of the script", `${GEN} ${DOLLAR}args\n`, `${DOLLAR}args`],
  ["an array", `${DOLLAR}all = @("a.yaml", "-it")\n${GEN} ${DOLLAR}all -o b.ts\n`, `${DOLLAR}all`],
  [
    "an array with no brackets",
    `${DOLLAR}all = 'a.yaml', '-it'\n${GEN} ${DOLLAR}all -o b.ts\n`,
    `${DOLLAR}all`,
  ],
  [
    "a list that grows",
    `${DOLLAR}all = "a.yaml"\n${DOLLAR}all += "-it"\n${GEN} ${DOLLAR}all -o b.ts\n`,
    `${DOLLAR}all`,
  ],
];

/** Texts that this file does not start for sure: they never change. */
export const UNCHANGED_POWERSHELL: readonly ProgramCase[] = [
  ["a function in the place of npx", `function npx { Write-Host $args }\n${GEN} a.yaml -it\n`],
  ["an alias in the place of npx", `Set-Alias npx Write-Host\n${GEN} a.yaml -it\n`],
  [
    "a lookup for a run that is not seen",
    `if (Get-Command openapi-typescript) { Invoke-Tool @("openapi-typescript", "a.yaml") }\n`,
  ],
  ["a message", `Write-Warning "Install it: pnpm add -D openapi-typescript"\n`],
  ["a message of a small name", `write-host "${GEN} a.yaml -it"\n`],
  ["an error", `throw "openapi-typescript a.yaml failed"\n`],
  ["a comment", `# ${GEN} a.yaml -it\n<#\n${GEN} a.yaml -it\n#>\n`],
  ["a here string", `${DOLLAR}x = @'\n${GEN} a.yaml -it\n'@\n`],
  ["a string over lines", `${DOLLAR}x = "\n${GEN} a.yaml -it\n"\n`],
  ["an array of a function", `Invoke-Frontend @("openapi-typescript", "a.yaml", "-it")\n`],
  ["words that a comma joins", `npx openapi-typescript, a.yaml -it\n`],
  ["words given as they are", `npx --% openapi-typescript a.yaml -it\n`],
  ["a held command", `${DOLLAR}command = "${GEN} a.yaml -it"\n`],
  ["an argument on the line after a comma", `Foo a,\n${GEN} a.yaml -it\n`],
  ["a version", `npx openapi-typescript@7 a.yaml -it\n`],
  ["a script with an open bracket", `${GEN} a.yaml -it\nif (x {\n`],
  ["a script with an open comment", `${GEN} a.yaml -it\n<# x\n`],
  ["a script with an open here string", `${GEN} a.yaml -it\nFoo @"\nx\n`],
  ["a script with an open name", `${GEN} a.yaml -it\nFoo "${DOLLAR}{x"\n`],
  ["a script with a needless bracket", `${GEN} a.yaml -it\n}\n`],
  ["a script with an open string", `${GEN} a.yaml -it\n${DOLLAR}x = "\n`],
];
