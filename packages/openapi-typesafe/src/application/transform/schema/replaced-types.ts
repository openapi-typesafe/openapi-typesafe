import type { ReplacedTypes } from "./schema-context.js";

/** Whether a user callback replaced a type in one pass (`ReplacedTypes`). */
export class TypeReplacements implements ReplacedTypes {
  private isAnyReplaced = false;

  record(): void {
    this.isAnyReplaced = true;
  }

  hasReplacements(): boolean {
    return this.isAnyReplaced;
  }
}
