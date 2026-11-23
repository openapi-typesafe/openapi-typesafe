import { describe, expect, it } from "vitest";
import { printNodes } from "../../../../src/application/print/print-nodes.js";
import {
  templateKeyTypes,
  withTemplatePathRefs,
} from "../../../../src/application/transform/document/path-template-refs.js";
import {
  irArray,
  irIndexedAccess,
  irRaw,
  irReference,
  irString,
  irUnion,
} from "../../../../src/domain/ir/constructors.js";
import type { IrDeclaration, IrType } from "../../../../src/domain/ir/nodes.js";
import type { PathItemObject } from "../../../../src/domain/openapi/path-item-object.js";
import type { SchemaTypeName } from "../../../../src/domain/openapi/schema-object.js";
import { fakeTransformContext } from "../../../fakes/transform-context.js";

const URL = "/items/{id}";
const TEMPLATE = `\`/items/\${number}\``;
const KEYS = new Map([[URL, TEMPLATE]]);

function alias(type: IrType): IrDeclaration {
  return { kind: "typeAlias", name: "A", isExported: false, type, comments: [] };
}

/** The printed type of `root["/items/{id}"]` after the rewrite. */
function rewritten(root: IrType): string {
  const [declaration] = withTemplatePathRefs(
    [alias(irIndexedAccess(root, irString(URL, "json")))],
    KEYS,
  );
  return printNodes([declaration as IrDeclaration]).trim();
}

describe("withTemplatePathRefs", () => {
  it("withTemplatePathRefs indexes paths and FlattenedDeepRequired<paths> by the template", () => {
    expect(rewritten(irReference("paths"))).toBe(`type A = paths[\`/items/\${number}\`];`);
    expect(rewritten(irReference("FlattenedDeepRequired", [irReference("paths")]))).toBe(
      `type A = FlattenedDeepRequired<paths>[\`/items/\${number}\`];`,
    );
  });

  it("withTemplatePathRefs keeps an index of another type or another argument", () => {
    expect(rewritten(irReference("Partial", [irReference("paths")]))).toBe(
      'type A = Partial<paths>["/items/{id}"];',
    );
    expect(rewritten(irReference("FlattenedDeepRequired", [irReference("components")]))).toBe(
      'type A = FlattenedDeepRequired<components>["/items/{id}"];',
    );
    const twoArguments = irReference("FlattenedDeepRequired", [
      irReference("paths"),
      irReference("paths"),
    ]);
    expect(rewritten(twoArguments)).toBe(
      'type A = FlattenedDeepRequired<paths, paths>["/items/{id}"];',
    );
    expect(rewritten(irReference("paths", [irReference("paths")]))).toBe(
      'type A = paths<paths>["/items/{id}"];',
    );
  });
});

describe("withTemplatePathRefs sharing", () => {
  const kept = irReference("Other");
  const untouched = alias(irUnion([irReference("components"), kept]));
  const indexed = irIndexedAccess(irReference("paths"), irString(URL, "json"));
  const origin = {
    kind: "indexedAccess",
    object: irReference("paths"),
    index: irString(URL, "json"),
  };

  it("withTemplatePathRefs returns a declaration without such an index as it is", () => {
    const declarations = [untouched, alias(irRaw("X", origin))];

    const [first, second] = withTemplatePathRefs(declarations, KEYS);

    expect(first).toBe(untouched);
    expect(second).toBe(declarations[1]);
  });

  it("withTemplatePathRefs copies only the path to a rewritten index", () => {
    const declaration = alias(irUnion([kept, irArray(indexed)]));

    const [written] = withTemplatePathRefs([declaration], KEYS);

    const type = written?.kind === "typeAlias" ? written.type : null;
    const [member, array] = type?.kind === "union" ? type.types : [];
    expect(written).not.toBe(declaration);
    expect(member).toBe(kept);
    expect(array?.kind === "array" ? array.element : null).toMatchObject({
      index: { kind: "raw" },
    });
    expect(declaration).toEqual(alias(irUnion([kept, irArray(indexed)])));
  });

  it("withTemplatePathRefs rewrites every index of one list and of one node", () => {
    const declaration = alias(irUnion([indexed, irIndexedAccess(indexed, indexed)]));

    const [written] = withTemplatePathRefs([declaration], KEYS);

    expect(printNodes([written as IrDeclaration]).trim()).toBe(
      `type A = paths[${TEMPLATE}] | paths[${TEMPLATE}][paths[${TEMPLATE}]];`,
    );
  });

  it("withTemplatePathRefs skips an enumerable key the host added to Object.prototype", () => {
    // An old library in the host process may add one; it is no part of the IR.
    Object.defineProperty(Object.prototype, "addedByHost", {
      value: indexed,
      enumerable: true,
      configurable: true,
      writable: true,
    });
    try {
      const [written] = withTemplatePathRefs([untouched], KEYS);

      expect(written).toBe(untouched);
    } finally {
      delete (Object.prototype as Record<string, unknown>).addedByHost;
    }
  });

  it("withTemplatePathRefs returns a new list the caller may change", () => {
    const declarations = [untouched];

    expect(withTemplatePathRefs(declarations, KEYS)).not.toBe(declarations);
  });
});

describe("templateKeyTypes", () => {
  const parameter = (name: string, type: SchemaTypeName): PathItemObject => ({
    get: {
      parameters: [{ name, in: "path", required: true, schema: { type } }],
      responses: {},
    },
  });
  const { context } = fakeTransformContext({ options: { pathParamsAsTypes: true } });

  it("templateKeyTypes gives each signature template its key types", () => {
    const keyTypes = templateKeyTypes({ "/items/{id}": parameter("id", "integer") }, context);

    expect(keyTypes.get(`\`/items/\${number}\``)).toEqual([
      { texts: ["/items/", ""], types: ["number"] },
    ]);
  });

  it("templateKeyTypes gives the union index of a boolean path the key types of its keys", () => {
    const keyTypes = templateKeyTypes({ "/flags/{on}": parameter("on", "boolean") }, context);

    expect(keyTypes.get('"/flags/true" | "/flags/false"')).toEqual([
      { texts: ["/flags/true"], types: [] },
      { texts: ["/flags/false"], types: [] },
    ]);
  });

  it("templateKeyTypes without --path-params-as-types has no key types", () => {
    const plain = fakeTransformContext().context;

    expect(templateKeyTypes({ "/items/{id}": parameter("id", "integer") }, plain).size).toBe(0);
  });
});
