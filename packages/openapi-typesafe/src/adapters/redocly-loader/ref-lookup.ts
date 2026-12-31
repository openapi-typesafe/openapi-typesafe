import { type Document, isRef } from "@redocly/openapi-core";
import {
  ANCHOR_REF,
  escapePointer,
  hasRef,
  joinPointer,
  nextTick,
  parseRef,
  REF_CYCLE_MESSAGE,
  type Ref,
  type RefStack,
  type ResolvedRef,
} from "./ref-resolution-steps.js";
import { segmentValue } from "./ref-targets.js";

/** Where the lookups of a walk start: its root, and the documents it loads. */
export interface LookupDocuments {
  readonly root: Document;
  /** The document at `uri`; undefined when it cannot be loaded. */
  loadDocument(base: Document, uri: string): Promise<Document | undefined>;
}

/** Follows `$ref`s as Redocly does (`followRef` in `lib/resolve.js`). */
export class RefLookup {
  readonly #documents: LookupDocuments;
  /** The anchors of the walked document, which the walk still fills while lookups wait. */
  readonly #anchors: ReadonlyMap<string, unknown>;

  constructor(documents: LookupDocuments, anchors: ReadonlyMap<string, unknown>) {
    this.#documents = documents;
    this.#anchors = anchors;
  }

  /** The target of the `$ref` of a node. */
  follow(document: Document, node: object, ref: Ref): Promise<ResolvedRef> {
    return this.#follow(document, ref, { prev: null, node });
  }

  async #follow(document: Document, ref: Ref, refStack: RefStack): Promise<ResolvedRef> {
    if (hasRef(refStack.prev, ref)) {
      throw new Error(REF_CYCLE_MESSAGE);
    }
    if (ANCHOR_REF.test(ref.$ref)) {
      await nextTick();
      return { resolved: true, node: this.#anchors.get(ref.$ref), document, nodePointer: ref.$ref };
    }
    const { uri, pointer } = parseRef(ref.$ref);
    const targetDocument =
      uri === null ? document : await this.#documents.loadDocument(document, uri);
    if (targetDocument === undefined) {
      return { resolved: false };
    }
    const found = await this.#followSegments(targetDocument, pointer, refStack);
    if (found.document !== undefined && isRef(found.node)) {
      return this.#follow(found.document, found.node, pushRef(refStack, found.node));
    }
    return found;
  }

  /** Follow the pointer segments; a `$ref` met on the way is resolved first. */
  async #followSegments(
    targetDocument: Document,
    segments: readonly string[],
    refStack: RefStack,
  ): Promise<ResolvedRef> {
    let document = targetDocument;
    let nodePointer = "#/";
    let target: unknown = targetDocument.parsed;
    for (const segment of segments) {
      if (typeof target !== "object") {
        return { resolved: true, node: undefined, document, nodePointer };
      }
      const { root } = this.#documents;
      const step = segmentValue(target, segment, { document, nodePointer, root });
      if (step !== undefined) {
        target = step;
      } else if (isRef(target)) {
        const resolved = await this.#follow(document, target, pushRef(refStack, target));
        document = resolved.document ?? document;
        if (typeof resolved.node !== "object") {
          return {
            resolved: true,
            node: undefined,
            document,
            nodePointer: resolved.nodePointer ?? nodePointer,
          };
        }
        nodePointer = resolved.nodePointer ?? nodePointer;
        const node = resolved.node ?? null;
        target = segmentValue(node, segment, { document, nodePointer, root });
      } else {
        return { resolved: true, node: undefined, document, nodePointer };
      }
      nodePointer = joinPointer(nodePointer, escapePointer(segment));
    }
    return { resolved: true, node: target, document, nodePointer };
  }
}

function pushRef(head: RefStack, node: unknown): RefStack {
  return { prev: head, node };
}
