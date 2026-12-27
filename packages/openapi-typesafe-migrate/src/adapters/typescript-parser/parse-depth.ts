import { SourceTooDeepError } from "../../application/ports.js";

/**
 * The result of parsing and walking a source file. The TypeScript parser and the walks over its
 * tree recurse once per level of nesting, so a file of a few thousand nested parentheses
 * exhausts the stack; the stack overflow becomes a SourceTooDeepError for that file, as the JSON
 * reader does for a deep config (json-text.ts), and the other files are still migrated.
 */
export function parsedDeepEnough<T>(path: string, parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof RangeError) {
      throw new SourceTooDeepError(path, { cause: error });
    }
    throw error;
  }
}
