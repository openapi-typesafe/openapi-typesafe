import { namesOriginalPackage } from "../../src/domain/package-names.js";
import type { Project } from "./decision-changes.js";

/** The shell scripts and husky hooks of a project, which the script reader reads whole. */
const SHELL_FILE_RE = /\.(?:sh|bash)$|(?:^|\/)\.husky\/[^_/][^/]*$/;

/** The strings of a JSON text that name an original package: the command strings among them. */
function jsonStrings(text: string): string[] {
  const found: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === "string" && namesOriginalPackage(value)) {
      found.push(value);
    } else if (typeof value === "object" && value !== null) {
      Object.values(value).forEach(visit);
    }
  };
  try {
    visit(JSON.parse(text));
  } catch {
    // A JSONC file the plain parser rejects holds no string these tests need.
  }
  return found;
}

/** The shell texts of a fixture project that the script reader reads: scripts, JSON commands. */
export function scriptTexts(project: Project): { path: string; text: string }[] {
  return Object.entries(project.files).flatMap(([path, text]) => {
    if (SHELL_FILE_RE.test(path)) {
      return [{ path, text }];
    }
    return path.endsWith(".json")
      ? jsonStrings(text).map((string) => ({ path, text: string }))
      : [];
  });
}
