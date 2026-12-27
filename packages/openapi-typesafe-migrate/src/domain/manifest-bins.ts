import { referencedProjectPath } from "./relative-references.js";

/**
 * The programs a package.json gives its users (`"bin": "./gen.sh"`, `"bin": { "gen": "./gen.sh"
 * }`): anyone who installs the package, and the project's own `npx gen -it`, runs the file with
 * any words, so its callers are never all visible (ADR-048, stage c).
 */

const BIN_KEY = "bin";

/** The project paths of the files a manifest's `bin` names, or undefined if it cannot be read. */
export function manifestBinPaths(
  manifestPath: string,
  text: string,
): readonly string[] | undefined {
  const parsed = parsedJson(text);
  if (parsed === undefined) {
    return undefined;
  }
  const bin = isRecord(parsed) ? parsed[BIN_KEY] : undefined;
  const written = typeof bin === "string" ? [bin] : isRecord(bin) ? Object.values(bin) : [];
  return written.flatMap((value) => {
    const path = typeof value === "string" ? referencedProjectPath(manifestPath, value) : undefined;
    return path === undefined ? [] : [path];
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The value of a JSON text, or undefined where it is no JSON (a manifest being edited). */
function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    // Only a syntax error means "not JSON"; the caller then reads the file's sites as open.
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}
