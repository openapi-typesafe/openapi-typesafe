import { GENERATOR_COMMAND } from "../domain/package-names.js";

/**
 * A Nix attribute that defines a package of the old generator's name (ADR-048, "Fail closed",
 * accounting): `openapi-typescript = final.callPackage ./packages/openapi-typescript { };`. The
 * key is the name of a definition, and a relative path names the project's own folder: neither
 * runs the generator. Any other mention on the line (`"${pkgs.openapi-typescript}/bin/…"`, a
 * command in a string) keeps the line a text the accounting reads.
 */

const NIX_FILE_RE = /\.nix$/i;
/** A binding of the old name at the start of a line, and the value it is given. */
const BINDING_RE = new RegExp(`^\\s*${GENERATOR_COMMAND}\\s*=(?!=)(.*)$`);
/** A relative path word of Nix (`./packages/x`, `../x`), which names a folder of the project. */
const RELATIVE_PATH_RE = /(?<![\w./-])\.\.?\/[\w./-]*/g;

/** Whether a path is a Nix file. */
export const isNixFile = (path: string): boolean => NIX_FILE_RE.test(path);

/** Whether a line of a file is a Nix binding that defines a package of the old name (above). */
export function isNixPackageBinding(path: string, line: string): boolean {
  if (!isNixFile(path)) {
    return false;
  }
  const value = BINDING_RE.exec(line)?.[1];
  const besidePaths = value?.split(RELATIVE_PATH_RE);
  return besidePaths?.every((part) => !part.includes(GENERATOR_COMMAND)) ?? false;
}
