import { registerHooks } from "node:module";

/**
 * Module hooks for a plain Node process that runs the package's TypeScript sources with type
 * stripping: the sources import each other as `./name.js`, which is `./name.ts` on disk.
 */
const SCRIPT_EXTENSION = ".js";
const SOURCE_EXTENSION = ".ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    const isRelativeScript = specifier.startsWith(".") && specifier.endsWith(SCRIPT_EXTENSION);
    if (!isRelativeScript) {
      return nextResolve(specifier, context);
    }
    try {
      return nextResolve(specifier, context);
    } catch {
      // Only the `.ts` source exists: the `.js` name is how TypeScript writes the import.
      return nextResolve(
        `${specifier.slice(0, -SCRIPT_EXTENSION.length)}${SOURCE_EXTENSION}`,
        context,
      );
    }
  },
});
