import {
  type BaseResolver,
  type Document,
  normalizeVisitors,
  type Config as RedoclyConfig,
  resolveDocument,
  walkDocument,
} from "@redocly/openapi-core";
import { walkTypesOf } from "./node-types.js";

/**
 * Whether Redocly's own walk of the document throws a `TypeError`, without any rule or decorator:
 * a run that failed with one then failed on the document, not in the user's code.
 */
export async function isWalkFailing(
  document: Document,
  resolver: BaseResolver,
  styleguide: RedoclyConfig["styleguide"],
): Promise<boolean> {
  const { version, types, rootType } = walkTypesOf(document, styleguide);
  try {
    const resolvedRefMap = await resolveDocument({
      rootDocument: document,
      rootType,
      externalRefResolver: resolver,
    });
    walkDocument({
      document,
      rootType,
      normalizedVisitors: normalizeVisitors([], types),
      resolvedRefMap,
      ctx: { problems: [], oasVersion: version, refTypes: new Map(), visitorsData: {} },
    });
    return false;
  } catch (error) {
    return error instanceof TypeError;
  }
}
