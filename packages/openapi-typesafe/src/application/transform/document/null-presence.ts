import type { IrDeclaration, IrReferenceType, IrType } from "../../../domain/ir/nodes.js";
import type { NestedReads } from "./nested-reads.js";
import { accessPlace, type Found, namesInText, type PrintedTypes } from "./printed-places.js";

/**
 * Whether the final types at a place admit `null` (`base-enum-choices.ts`): yes, no, or the read
 * cannot tell (raw text that names other types, a generic type).
 */
export type NullAdmission = "yes" | "no" | "unknown";

/** Keywords whose type admits `null`. */
const NULL_KEYWORDS: ReadonlySet<string> = new Set(["null", "any", "unknown"]);
const NULL_WORD_RE = /\bnull\b/;

/** A union admits `null` where any part does. */
function admittedByAny(admissions: readonly NullAdmission[]): NullAdmission {
  if (admissions.includes("yes")) {
    return "yes";
  }
  return admissions.includes("unknown") ? "unknown" : "no";
}

/** An intersection admits `null` where every part does; with no part, nothing leaves it out. */
export function admittedByAll(admissions: readonly NullAdmission[]): NullAdmission {
  if (admissions.includes("no")) {
    return "no";
  }
  return admissions.includes("unknown") ? "unknown" : "yes";
}

/** A raw type that names no other type admits `null` where it writes it. */
function rawAdmission(text: string): NullAdmission {
  if (namesInText(text).length > 0) {
    return "unknown";
  }
  return NULL_WORD_RE.test(text) ? "yes" : "no";
}

/** Whether a choice of another place adds its `null` back (`Settled`). */
export type IsChoiceNullAdded = (choice: IrReferenceType) => boolean;

/** Reads whether the final types admit `null`, each place once (`NestedReads`). */
export class NullPresence {
  private readonly printed: PrintedTypes;
  private readonly reads: NestedReads;
  private readonly isChoiceNullAdded: IsChoiceNullAdded;

  constructor(printed: PrintedTypes, reads: NestedReads, isChoiceNullAdded: IsChoiceNullAdded) {
    this.printed = printed;
    this.reads = reads;
    this.isChoiceNullAdded = isChoiceNullAdded;
  }

  admissionIn(found: Found): NullAdmission {
    if (found.kind === "type") {
      return this.admissionOf(found.type);
    }
    return found.kind === "place" ? this.admissionAt(found.segments) : "unknown";
  }

  private admissionAt(segments: readonly string[]): NullAdmission {
    const read = () =>
      admittedByAll(this.printed.foundAt(segments).map((found) => this.admissionIn(found)));
    const fallbacks = { cycle: "unknown", cut: "unknown" } as const;
    return this.reads.once(JSON.stringify(["null", segments]), read, fallbacks);
  }

  private admissionOf(type: IrType): NullAdmission {
    switch (type.kind) {
      case "keyword":
        return NULL_KEYWORDS.has(type.keyword) ? "yes" : "no";
      case "reference":
        return this.referenceAdmission(type);
      case "indexedAccess": {
        const place = accessPlace(type);
        return place === null ? "unknown" : this.admissionAt(place);
      }
      case "union":
        return admittedByAny(type.types.map((part) => this.admissionOf(part)));
      case "intersection":
        return admittedByAll(type.types.map((part) => this.admissionOf(part)));
      case "raw":
        return rawAdmission(type.text);
      default:
        // Literals, objects, arrays and tuples are no `null`.
        return "no";
    }
  }

  private referenceAdmission(type: IrReferenceType): NullAdmission {
    if (type.baseEnumChoice !== undefined) {
      return this.isChoiceNullAdded(type) ? "yes" : "no";
    }
    if (type.typeArguments.length > 0) {
      return "unknown";
    }
    const read = () => this.declarationAdmission(this.printed.declaration(type.name));
    const fallbacks = { cycle: "unknown", cut: "unknown" } as const;
    return this.reads.once(JSON.stringify(["null", type.name]), read, fallbacks);
  }

  private declarationAdmission(declaration: IrDeclaration | undefined): NullAdmission {
    if (declaration?.kind === "typeAlias") {
      return this.admissionOf(declaration.type);
    }
    // An enum or an interface is no `null`; anything else is not read.
    return declaration?.kind === "enum" || declaration?.kind === "interface" ? "no" : "unknown";
  }
}
