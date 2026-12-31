import { ERROR_CODES, OpenAPITypesafeError } from "../errors.js";
import { ALIAS_EXPANSION_MIN_NODES, isAliasExpansionExcessive } from "./alias-expansion.js";

/**
 * The one walk over a bundled document. In a value without a type (an `x-` key, an `example`),
 * the bundler puts the target of a `$ref` in its place, so the document shares objects there: two
 * references per schema double the places at each level, and a schema that refers to itself
 * contains itself. The walk enters an object again only if the pass noted something in it.
 */

/** Builds the keys from the root to the object that is being read. */
export type PathReader = () => string[];

/**
 * Reads one object, and tells whether the pass notes it. A noted object is read again at each of
 * its places, since each has its own pointer; what holds no noted object is read once.
 */
export type ObjectReader = (value: JsonObject, path: PathReader) => boolean;

type JsonObject = Record<string, unknown>;

/** Shared objects at more places than a YAML file may expand to with its aliases. */
export function repeatedTooOftenError(): OpenAPITypesafeError {
  return new OpenAPITypesafeError({
    code: ERROR_CODES.SCHEMA_TOO_DEEP,
    message:
      "The schema is nested too deeply to transform: the $refs inside its extensions, examples, " +
      `defaults and enums repeat the same objects at more than ${ALIAS_EXPANSION_MIN_NODES} places`,
    details: { step: "transform" },
  });
}

class DocumentWalk {
  /** Objects read before that hold no noted object. */
  private readonly passed = new Set<object>();
  /** Objects that hold a noted one. */
  private readonly noted = new Set<object>();
  /** The keys from the root to the object that is being read. */
  private readonly keys: string[] = [];
  private readonly path: PathReader = () => [...this.keys];
  private places = 0;
  /** Whether the walk came to an object a second time. */
  isShared = false;
  private readonly read: ObjectReader;

  constructor(read: ObjectReader) {
    this.read = read;
  }

  /** Read a container and all below it, depth first; tells whether anything in it was noted. */
  visit(node: object): boolean {
    if (this.passed.has(node)) {
      this.isShared = true;
      return false;
    }
    const isOwnNoted = !Array.isArray(node) && this.read(node as JsonObject, this.path);
    const isNoted = this.visitEntries(node) || isOwnNoted;
    if (isNoted) {
      this.countPlace(node);
    } else {
      this.passed.add(node);
    }
    return isNoted;
  }

  private visitEntries(node: object): boolean {
    let isNoted = false;
    for (const key of Object.keys(node)) {
      const child = (node as JsonObject)[key];
      if (typeof child === "object" && child !== null) {
        this.keys.push(key);
        isNoted = this.visit(child) || isNoted;
        this.keys.pop();
      }
    }
    return isNoted;
  }

  private countPlace(node: object): void {
    this.isShared ||= this.noted.has(node);
    this.noted.add(node);
    this.places += 1;
    if (isAliasExpansionExcessive({ stored: this.noted.size, expanded: this.places })) {
      throw repeatedTooOftenError();
    }
  }
}

/**
 * Call `read` for every object of the document, depth first. An object that contains itself runs
 * out of call stack, which the caller reports as it does for any nesting too deep for it. Returns
 * whether an object is at two places.
 */
export function walkDocumentObjects(document: unknown, read: ObjectReader): boolean {
  if (typeof document !== "object" || document === null) {
    return false;
  }
  const walk = new DocumentWalk(read);
  walk.visit(document);
  return walk.isShared;
}
