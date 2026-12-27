/**
 * With `--root-types-keep-casing` the golden generator kept characters in the names of the schema
 * root types that cannot be in an identifier (`SchemaA-b`), so the output did not compile. The
 * current generator writes `_` for each, and numbers a name an earlier schema took: `A-b` and `A_b`
 * give `SchemaA_b` and `SchemaA_b_2`.
 */

/** A character that cannot be part of a TypeScript identifier (ADR-019 uses the same table). */
const NON_IDENTIFIER_CHARACTER = /[^\p{ID_Continue}$\u200C\u200D]/gu;
/** A schema root type: kept casing applies to these only, and they have the `Schema` prefix. */
const SCHEMA_ROOT_TYPE = /^export type (Schema[^\s=<]*) = (?=components\['schemas'\])/gm;
const FIRST_NUMBER = 2;

function freeName(name: string, taken: ReadonlySet<string>): string {
  let free = name;
  for (let number = FIRST_NUMBER; taken.has(free); number++) {
    free = `${name}_${number}`;
  }
  return free;
}

/** The golden text with every schema root type named as the current generator names it. */
export function withIdentifierRootTypeNames(golden: string): string {
  const taken = new Set<string>();
  return golden.replace(SCHEMA_ROOT_TYPE, (_match, name: string) => {
    const free = freeName(name.replace(NON_IDENTIFIER_CHARACTER, "_"), taken);
    taken.add(free);
    return `export type ${free} = `;
  });
}
