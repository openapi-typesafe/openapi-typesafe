import type { ManualStep } from "./migration-findings.js";
import { MIGRATED_GENERATOR_COMMAND, mayNameGenerator, PACKAGE_RENAMES } from "./package-names.js";
import { isSentenceAboutName } from "./prose-words.js";
import { migrateCommand } from "./script-migration.js";
import type { SourceString } from "./source-migration.js";
import { lineLocator } from "./text-lines.js";

/** No location: the step names the line of the string instead. */
const NO_LOCATION = "";

/**
 * Whether a string may hold a command the migration changes: one that may name an original
 * package (package-names.ts), or the new generator, whose old flags it renames.
 */
const mayNameCommand = (value: string): boolean =>
  mayNameGenerator(value) || value.includes(MIGRATED_GENERATOR_COMMAND);

/**
 * Strings of a source file that run the generator, such as `execSync("npx openapi-typescript …")`
 * or the command of `spawn` with `shell: true`. They are reported with the migrated command, not
 * changed: a string is data, and only the author knows that it reaches a shell.
 */
export function commandStringSteps(text: string, strings: readonly SourceString[]): ManualStep[] {
  const lineOf = lineLocator(text);
  return strings.flatMap((found) => {
    // A string that is just a package name is reported by the specifier migration.
    // A sentence about the package (`console.log("openapi-typescript is used …")`) runs nothing.
    // A string that may name no generator, old or new, has nothing the command reader changes;
    // skipping it keeps a large source file from paying a shell reading for each string.
    if (
      !mayNameCommand(found.value) ||
      found.isModuleSpecifier ||
      PACKAGE_RENAMES.has(found.value) ||
      isSentenceAboutName(found.value)
    ) {
      return [];
    }
    const migrated = migrateCommand(found.value, NO_LOCATION).text;
    return migrated === found.value
      ? []
      : [{ kind: "command-string" as const, line: lineOf(found.start), to: migrated }];
  });
}
