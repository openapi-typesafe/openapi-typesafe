import type { ShellAssignment } from "../shell-assignments.js";
import type { NameAttributes, VariableAttributes } from "./variable-attributes.js";
import type { Writes } from "./write-collector.js";

/**
 * A command's writes as the attributes of its names make them (variable-attributes.ts): a set
 * of a cased name or of a name reference gives no value the tool reads; a write through a
 * reference writes its targets, any name where one is not known; a set of an integer name whose
 * value is not a plain number is arithmetic that may write any name. A declaration of a name
 * reference is not a write through it.
 */

/** A value that arithmetic reads as a number only, with no name in it. */
const PLAIN_NUMBER_RE = /^\s*[-+]?\d+\s*$/;

/** What a write of a name with these attributes writes besides the name: its targets, or any. */
const throughReference = (attributes: NameAttributes): string[] | undefined =>
  attributes.targets === undefined ? undefined : [...attributes.targets];

/** Whether the attributes change what a set of the name gives. */
const changesSet = (attributes: NameAttributes, isDeclaration: boolean): boolean =>
  attributes.isCased || attributes.isInteger || (attributes.isReference && !isDeclaration);

/** Applies the attributes of a text's names to one command's writes (above). */
export function applyAttributes(
  writes: Writes,
  attributes: VariableAttributes,
  isReferenceDeclaration: boolean,
): void {
  const kept: ShellAssignment[] = [];
  for (const set of writes.sets) {
    const of = attributes.of(set.name);
    if (of === undefined || !changesSet(of, isReferenceDeclaration)) {
      kept.push(set);
      continue;
    }
    writes.end([set.name]);
    writes.end(of.isInteger && !PLAIN_NUMBER_RE.test(set.value) ? undefined : []);
    writes.end(of.isReference && !isReferenceDeclaration ? throughReference(of) : []);
  }
  writes.sets = kept;
  if (isReferenceDeclaration) {
    return;
  }
  for (const name of [...writes.ends, ...writes.unsets, ...writes.locals]) {
    const of = attributes.of(name);
    writes.end(of?.isReference === true ? throughReference(of) : []);
  }
}
