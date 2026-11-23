import type { ReplacedTypes } from "./schema-context.js";

/** Whether a user callback replaced a type, or a variant's members were taken (`ReplacedTypes`). */
export class TypeReplacements implements ReplacedTypes {
  private isAnyReplaced = false;
  private hasVariantChoice = false;

  record(): void {
    this.isAnyReplaced = true;
  }

  recordVariantChoice(): void {
    this.hasVariantChoice = true;
  }

  hasReplacements(): boolean {
    return this.isAnyReplaced;
  }

  hasVariantChoices(): boolean {
    return this.hasVariantChoice;
  }
}
