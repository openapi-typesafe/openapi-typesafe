import type { IrMember, IrType } from "../../../domain/ir/nodes.js";
import { MemberIndex } from "../member-index.js";
import { propertyKey } from "./evaluation.js";
import type { DeclaredTypes } from "./footer-types.js";
import type { RawKeyTypes } from "./signature-index.js";
import { TypeEvaluator } from "./type-evaluation.js";

/**
 * The types of one path alone. With `--path-params-as-types` a URL reads each template it matches,
 * so `paths["/pets/{kind}/toys"]` is also the path item of `/pets/{id}` (ADR-028): what the
 * document says about the path is its own member of `paths`.
 */

/** The keys of each templated path's members of `paths`, by the text that indexes it. */
export type TemplatedPathKeys = ReadonlyMap<string, ReadonlySet<string>>;

const PATHS_TYPE_NAME = "paths";

/** The text of the first index of a location: `/pets/{id}` in `paths["/pets/{id}"]["get"]`. */
function firstIndexText(location: IrType): string | undefined {
  if (location.kind !== "indexedAccess") {
    return undefined;
  }
  if (location.object.kind === "indexedAccess") {
    return firstIndexText(location.object);
  }
  const { index } = location;
  if (index.kind === "raw") {
    return index.text;
  }
  return index.kind === "stringLiteral" ? index.value : undefined;
}

/** The members of an object type, or of the parts of an intersection of them. */
function membersOf(type: IrType): readonly IrMember[] {
  if (type.kind === "intersection") {
    return type.types.flatMap(membersOf);
  }
  return type.kind === "object" ? type.members : [];
}

function memberText(member: IrMember): string | undefined {
  if (member.kind === "property") {
    return propertyKey(member.name);
  }
  return member.parameterType.kind === "raw" ? member.parameterType.text : undefined;
}

/** The templated paths of `--path-params-as-types`, as the check reads them. */
export interface TemplatedPathTypes {
  /** The key types of the raw keys written for them. */
  readonly keyTypes: RawKeyTypes;
  /** The keys each one is written with. */
  readonly pathKeys: TemplatedPathKeys;
}

/** A member of `paths` and its position there. */
interface PathMember {
  readonly position: number;
  readonly member: IrMember;
}

function membersByText(paths: IrType | undefined): ReadonlyMap<string, readonly PathMember[]> {
  const byText = new Map<string, PathMember[]>();
  const members = paths === undefined ? [] : membersOf(paths);
  members.forEach((member, position) => {
    const text = memberText(member) ?? "";
    const known = byText.get(text) ?? [];
    known.push({ position, member });
    byText.set(text, known);
  });
  return byText;
}

/**
 * The evaluators of single paths: each reads only the members of `paths` that its path is written
 * with. A path has one evaluator for all its arrays, and the members of `paths` are indexed once,
 * so the work grows with the arrays, not with the arrays times the paths.
 */
export class OwnPathEvaluators {
  private readonly declared: DeclaredTypes;
  private readonly templated: TemplatedPathTypes;
  private readonly memberIndex = new MemberIndex();
  private readonly evaluators = new Map<string, TypeEvaluator>();
  private members: ReadonlyMap<string, readonly PathMember[]> | undefined;

  constructor(declared: DeclaredTypes, templated: TemplatedPathTypes) {
    this.declared = declared;
    this.templated = templated;
  }

  /**
   * The evaluator of the path that a location is in; null for a location in no templated path. A
   * location in a component has a name that starts with no slash, so it is no URL of a path.
   */
  evaluatorAt(location: IrType): TypeEvaluator | null {
    const path = firstIndexText(location) ?? "";
    const keys = this.templated.pathKeys.get(path);
    if (keys === undefined) {
      return null;
    }
    const evaluator = this.evaluators.get(path) ?? this.evaluatorOf(keys);
    this.evaluators.set(path, evaluator);
    return evaluator;
  }

  private evaluatorOf(keys: ReadonlySet<string>): TypeEvaluator {
    this.members ??= membersByText(this.declared.get(PATHS_TYPE_NAME));
    const { members, declared } = this;
    const own = [...keys].flatMap((key) => members.get(key) ?? []);
    own.sort((first, second) => first.position - second.position);
    const paths: IrType = { kind: "object", members: own.map(({ member }) => member) };
    const ownDeclared = {
      get: (name: string) => (name === PATHS_TYPE_NAME ? paths : declared.get(name)),
    };
    return new TypeEvaluator(ownDeclared, this.templated.keyTypes, this.memberIndex);
  }
}
