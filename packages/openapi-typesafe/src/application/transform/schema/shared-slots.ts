import { appendPointer, type PointerSegment } from "../../../domain/openapi/json-pointer.js";

/** Short names for a holder, the path it is at, and a step from it: the same three, one name. */
class PlaceNames {
  private readonly names = new Map<string | null, Map<string | undefined, Map<string, string>>>();
  private count = 0;

  nameOf(holder: string | null, path: string | undefined, step: string): string {
    const byPath = this.names.get(holder) ?? new Map<string | undefined, Map<string, string>>();
    this.names.set(holder, byPath);
    const byStep = byPath.get(path) ?? new Map<string, string>();
    byPath.set(path, byStep);
    const known = byStep.get(step);
    if (known !== undefined) {
      return known;
    }
    this.count += 1;
    const name = String(this.count);
    byStep.set(step, name);
    return name;
  }
}

/**
 * Short names for the slots of a run (`SchemaRequest.sharedSlot`): the steps that lead into a
 * schema typed at its holder's location, each with the path it was taken at. The same steps get
 * the same name, and other steps another one. A name does not grow with the steps: the steps
 * written into the slot itself would double its length with each level of nested arrays.
 *
 * The paths of a run are kept here too, one text per path: a schema nested in unions is a base at
 * every level above it, and a text of its own for each took gigabytes at 700 levels.
 */
export class SharedSlots {
  private readonly slots = new PlaceNames();
  private readonly variants = new PlaceNames();
  private readonly paths = new Map<string | undefined, Map<string, string>>();

  /** The slot of a schema one step into the schema that has the slot `holder`. */
  after(holder: string, path: string | undefined, step: readonly unknown[]): string {
    return this.slots.nameOf(holder, path, JSON.stringify(step));
  }

  /** The key of a union variant typed inline at a path and slot; no `$ref` reads like it. */
  variantAt(slot: string | null, path: string): string {
    return `variant ${this.variants.nameOf(slot, path, "")}`;
  }

  /** The path at `segments` below another (`appendPointer`). */
  pathBelow(path: string | undefined, segments: readonly PointerSegment[]): string {
    const below = this.paths.get(path) ?? new Map<string, string>();
    this.paths.set(path, below);
    const step = JSON.stringify(segments);
    const known = below.get(step) ?? appendPointer(path, segments);
    below.set(step, known);
    return known;
  }
}
