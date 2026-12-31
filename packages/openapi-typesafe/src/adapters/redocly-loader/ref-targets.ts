import type { Document } from "@redocly/openapi-core";
import { EXPECTED } from "../../domain/openapi/document-reads.js";
import { InvalidValueError } from "../../domain/openapi/invalid-value-error.js";
import { shownSource } from "./invalid-value-places.js";
import { shownPointer } from "./ref-resolution-steps.js";

/** A value that a `$ref` pointer passes through, and where it is. */
export interface TargetPlace {
  readonly document: Document;
  readonly nodePointer: string;
  /** The root document, which errors do not name. */
  readonly root: Document;
}

/**
 * The value a pointer segment names in a target; undefined where there is none. Redocly fails with
 * a `TypeError` for a `null` target. As in Redocly, a segment such as `constructor` also finds the
 * member of `Object.prototype`: a `$ref` in an example is data, and must not fail for its text.
 */
export function segmentValue(target: object | null, segment: string, place: TargetPlace): unknown {
  if (target === null) {
    const source = shownSource(place.document.source.absoluteRef, place.root);
    const path = shownPointer(place.nodePointer);
    throw new InvalidValueError({ expected: EXPECTED.OBJECT, value: target }, { path, source });
  }
  return (target as Record<string, unknown>)[segment];
}
