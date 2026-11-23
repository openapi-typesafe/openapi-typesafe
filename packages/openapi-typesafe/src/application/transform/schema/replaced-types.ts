import type { ReplacedTypes } from "./schema-context.js";

const SEGMENT_SEPARATOR = "/";

/**
 * The locations whose type a user callback replaced in one pass (`ReplacedTypes`). A location
 * path is a pointer of the generated types (`#/components/schemas/Pet/mode`): the type at a
 * location is part of the type of each location its path starts with.
 */
export class ReplacedTypeLocations implements ReplacedTypes {
  private readonly paths = new Set<string>();

  record(path: string | undefined): void {
    if (path !== undefined) {
      this.paths.add(path);
    }
  }

  hasReplacements(): boolean {
    return this.paths.size > 0;
  }

  isReplaced(location: string): boolean {
    for (let holder = location; holder.length > 0; ) {
      if (this.paths.has(holder)) {
        return true;
      }
      holder = holder.slice(0, Math.max(holder.lastIndexOf(SEGMENT_SEPARATOR), 0));
    }
    return false;
  }
}
