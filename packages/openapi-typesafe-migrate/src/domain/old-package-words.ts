import { NPM_SPECIFIER_PREFIX } from "./command-launchers.js";

/** A package name as a command or a setting writes it (`npm:openapi-fetch@1`). */

/** A package name with an optional `npm:` prefix and `@version`. */
export function packageReference(value: string): { name: string; isPinned: boolean } {
  const bare = value.startsWith(NPM_SPECIFIER_PREFIX)
    ? value.slice(NPM_SPECIFIER_PREFIX.length)
    : value;
  const at = bare.indexOf("@", 1);
  return { name: at === -1 ? bare : bare.slice(0, at), isPinned: at !== -1 };
}
