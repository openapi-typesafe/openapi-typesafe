import { describe, expect, it } from "vitest";
import type { TemplateShape } from "../../../../src/application/transform/document/template-key-match.js";
import {
  type IntersectionFacts,
  type IntersectionTypes,
  PartsByKey,
  partsRead,
} from "../../../../src/application/transform/footer/intersection-reads.js";
import type { RawKeyTypes } from "../../../../src/application/transform/footer/signature-candidates.js";
import { MemberIndex } from "../../../../src/application/transform/member-index.js";
import {
  irKeyword,
  irObject,
  irProperty,
  irRaw,
  irString,
  irStringIndexSignature,
} from "../../../../src/domain/ir/constructors.js";
import type { IrMember, IrObjectType } from "../../../../src/domain/ir/nodes.js";

/** The parts of an intersection a key may read (`intersection-reads.ts`). */

const USERS = `\`/users/\${number}\``;
const ANY_PATH = `\`/\${string}/z\``;
const CALLBACK = "`callback`";
const A_OR_B = `\`/b\` | \`/a\``;
const B_OR_TO_STRING = `\`/b\` | \`toString\``;
const KEY_TYPES: RawKeyTypes = new Map([
  [
    B_OR_TO_STRING,
    [
      { texts: ["/b"], types: [] },
      { texts: ["toString"], types: [] },
    ],
  ],
  [
    A_OR_B,
    [
      { texts: ["/b"], types: [] },
      { texts: ["/a"], types: [] },
    ],
  ],
  [USERS, [{ texts: ["/users/", ""], types: ["number"] }]],
  [ANY_PATH, [{ texts: ["/", "/z"], types: ["string"] }]],
]);

const literal = (text: string): TemplateShape => ({ texts: [text], types: [] });
const property = (name: string) =>
  irProperty({ kind: "string", value: name }, irString(name, "json"));

function signature(keyType: string): IrMember {
  return {
    kind: "indexSignature",
    parameterName: "path",
    parameterType: irRaw(keyType),
    type: irKeyword("unknown"),
    isReadonly: false,
    comments: [],
  };
}

function partsOf(parts: readonly IrObjectType[], key: TemplateShape): number[] | null {
  return new PartsByKey(parts, new MemberIndex(), KEY_TYPES).partsOf(key);
}

const PARTS = [
  irObject([property("/a"), signature(USERS)]),
  irObject([signature(ANY_PATH)]),
  irObject([property("/a"), property("/users/me")]),
  irObject([property("/b"), property("/users/")]),
];

describe("PartsByKey", () => {
  it("partsOf a literal key gives the parts with its property or a matching template", () => {
    expect(partsOf(PARTS, literal("/a"))).toEqual([0, 2]);
    expect(partsOf(PARTS, literal("/users/me"))).toEqual([0, 2]);
    expect(partsOf(PARTS, literal("/x/z"))).toEqual([1]);
    expect(partsOf(PARTS, literal("/c"))).toEqual([]);
  });

  it("partsOf a template key gives the parts with a template it may match, not properties", () => {
    const users = KEY_TYPES.get(USERS)?.[0] as TemplateShape;

    expect(partsOf(PARTS, users)).toEqual([0]);
  });

  it("partsOf a key gives every part with a string signature or a key type not modeled", () => {
    const stringPart = irObject([irStringIndexSignature("key", irKeyword("unknown"))]);
    const callbackPart = irObject([signature(CALLBACK)]);

    expect(partsOf([...PARTS, stringPart, callbackPart], literal("/b"))).toEqual([3, 4, 5]);
  });

  it("partsOf a key every object has gives null, so every part is read", () => {
    expect(partsOf(PARTS, literal("toString"))).toBeNull();
  });
});

describe("partsRead", () => {
  const types: IntersectionTypes = {
    keyTypes: KEY_TYPES,
    memberIndex: new MemberIndex(),
    membersOf: () => [],
  };
  const facts: IntersectionFacts = {
    parts: PARTS,
    isNever: false,
    byKey: new PartsByKey(PARTS, types.memberIndex, KEY_TYPES),
  };

  it("partsRead of an index with one key gives only the parts that may hold it", () => {
    expect(partsRead(types, facts, irRaw(USERS))).toEqual([PARTS[0]]);
  });

  it("partsRead of an index with several keys gives the parts that may hold one, in order", () => {
    expect(partsRead(types, facts, irRaw(A_OR_B))).toEqual([PARTS[0], PARTS[2], PARTS[3]]);
  });

  it("partsRead of an index with a key every object has gives every part", () => {
    expect(partsRead(types, facts, irRaw(B_OR_TO_STRING))).toEqual(PARTS);
  });

  it("partsRead of an index whose key is not modeled gives every part", () => {
    expect(partsRead(types, facts, irRaw(CALLBACK))).toEqual(PARTS);
  });
});
