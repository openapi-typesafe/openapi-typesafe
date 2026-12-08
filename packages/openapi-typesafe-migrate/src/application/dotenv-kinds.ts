import { migrateDotenvData, migrateSourcedDotenv } from "../domain/script-migration.js";
import type { FileKind } from "./config-steps.js";

/**
 * A dotenv file is data that dotenv, Docker or Compose read whole (dotenv-migration.ts): steps
 * only, for every file, as an old flag in a value names no program.
 */
export const dotenvData: FileKind["migrate"] = (text, path) => migrateDotenvData(text, path);

/** A dotenv file that a shell sources: the shell's reading, where dotenv reads alike. */
export const sourcedDotenv: FileKind["migrate"] = (text, path, context) =>
  migrateSourcedDotenv(text, path, context.sourcedScripts.siteOf(path));
