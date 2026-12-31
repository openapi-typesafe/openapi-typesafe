import {
  irKeyword,
  irObject,
  irProperty,
  irStringIndexSignature,
} from "../../../domain/ir/constructors.js";
import type { IrMember, IrPropertySignature, IrType } from "../../../domain/ir/nodes.js";
import { toPropertyName } from "../../../domain/ir/property-name.js";
import {
  EXPECTED,
  objectMapAt,
  presentMapAt,
  refOfReference,
} from "../../../domain/openapi/document-reads.js";
import { appendPointer } from "../../../domain/openapi/json-pointer.js";
import {
  type ContentMap,
  isMediaTypeComponentRef,
  type MediaTypeObject,
} from "../../../domain/openapi/media-type-object.js";
import type { ResponseObject } from "../../../domain/openapi/response-object.js";
import { documentEntries } from "../document-entries.js";
import { refType } from "../ref-type.js";
import type { SchemaContext, SchemaLocation } from "../schema/schema-context.js";
import { UNKNOWN_TYPE } from "../shared-types.js";
import { documentMember } from "./document-member.js";
import { headerType } from "./header.js";
import { contentEntryType, itemContentMember, mediaTypeType } from "./media-type.js";

type HeaderEntry = NonNullable<ResponseObject["headers"]>[string];
type ContentEntry = NonNullable<ResponseObject["content"]>[string];

function headerMember(
  name: string,
  header: HeaderEntry,
  location: SchemaLocation,
  context: SchemaContext,
): IrPropertySignature {
  // A referenced header counts as required: the reference does not say otherwise.
  const isReference = "$ref" in header;
  const type = isReference
    ? refType(refOfReference(header))
    : headerType(
        header,
        { ...location, path: appendPointer(location.path, ["headers", name]) },
        context,
      );
  return documentMember(name, type, header, {
    isReadonly: context.options.immutable,
    isOptional: !isReference && !header.required,
  });
}

/** The listed headers, then `[name: string]: unknown`, because servers may send others. */
function headersMember(
  response: ResponseObject,
  location: SchemaLocation,
  context: SchemaContext,
): IrPropertySignature {
  const entries = documentEntries(
    objectMapAt<HeaderEntry>(response, "headers", EXPECTED.HEADER),
    context.options,
  );
  const members: IrMember[] = entries.map(([name, header]) =>
    headerMember(name, header, location, context),
  );
  members.push(irStringIndexSignature("name", UNKNOWN_TYPE, context.options.immutable));
  return irProperty(toPropertyName("headers"), irObject(members));
}

/**
 * One media type of a response. The original reads a `$ref` entry as a media type without a
 * schema, so it is `unknown`; a `$ref` to an OpenAPI 3.2 media type component is typed as it.
 */
function mediaTypeEntryType(
  entry: ContentEntry,
  location: SchemaLocation,
  context: SchemaContext,
): IrType {
  const isReference = typeof entry === "object" && "$ref" in entry;
  return isReference && isMediaTypeComponentRef(entry.$ref)
    ? contentEntryType(entry, location, context)
    : mediaTypeType(entry as MediaTypeObject, location, context);
}

/** The media types of a response. The original types one that is no object as `unknown`. */
function contentOf(response: ResponseObject): ContentMap {
  return presentMapAt<ContentEntry>(response, "content", EXPECTED.MEDIA_TYPE);
}

/** `content` with one member per media type, or `content?: never` when there are none. */
function contentMember(
  response: ResponseObject,
  location: SchemaLocation,
  context: SchemaContext,
): IrPropertySignature {
  const entries = documentEntries(contentOf(response), context.options);
  const members = entries.map(([contentType, entry]) => {
    const path = appendPointer(location.path, ["content", contentType]);
    const type = mediaTypeEntryType(entry, { ...location, path }, context);
    return documentMember(contentType, type, entry, { isReadonly: context.options.immutable });
  });
  const name = toPropertyName("content");
  return members.length > 0
    ? irProperty(name, irObject(members))
    : irProperty(name, irKeyword("never"), { isOptional: true });
}

/**
 * A response (OpenAPI 3.2 §4.8.17): `{ headers: {…}; content: {…} }`, and `itemContent` when a
 * media type has an `itemSchema`. No member is readonly, even with --immutable, as in the original.
 */
export function responseType(
  response: ResponseObject,
  location: SchemaLocation,
  context: SchemaContext,
): IrType {
  const itemContent = itemContentMember(contentOf(response), location, context, {
    isReadonly: false,
  });
  return irObject([
    headersMember(response, location, context),
    contentMember(response, location, context),
    ...(itemContent ? [itemContent] : []),
  ]);
}
