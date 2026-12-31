import type { Document } from "@redocly/openapi-core";
import type { DocumentValueError } from "../../domain/openapi/invalid-value-error.js";
import { pointerOfObject } from "../../domain/openapi/named-places.js";
import { redactLocationSecrets } from "../../domain/url-secrets.js";
import type { LoadedDocument } from "./unsupported-keys.js";

/** The name an error gives a document: none for the root, else its location without secrets. */
export function shownSource(source: string, root: Document): string | undefined {
  return source === root.source.absoluteRef ? undefined : redactLocationSecrets(source);
}

/** An error about a value of one of the loaded documents, with the value's place. */
export function withLoadedPlaceNamed(
  error: DocumentValueError,
  root: Document,
  documents: readonly LoadedDocument[],
): DocumentValueError {
  if (error.holder === undefined) {
    return error;
  }
  for (const { parsed, source } of documents) {
    const pointer = pointerOfObject(parsed, error.holder);
    if (pointer !== undefined) {
      return error.at(pointer, shownSource(source, root));
    }
  }
  return error;
}
