/**
 * Where a name of a chain of layers (layered-effect.ts) is set: the nearest layer at or below a
 * layer that sets it (ADR-048, eighteenth review). A walk down the chain costs its length for a
 * name that only a far layer sets, which every layer of a ring of sourced files reads: square
 * work. So each chain keeps, per name, the layers that set it, and each layer its depth, the
 * count of conditional layers down to the bottom, and jumps of 2^k layers down (binary lifting):
 * the nearest setter is the deepest one whose ancestor at its depth is itself, found in
 * O(log n) per candidate, and whether a conditional layer lies between is a difference of
 * counts. A short walk first finds a name set close below, as most are, with no candidate list.
 */

/** A layer's place in its chain. */
export interface LayerPlace<L> {
  readonly layer: L;
  readonly depth: number;
  /** The conditional layers from this one down, itself included. */
  readonly conditionals: number;
  /** The layers 1, 2, 4, … below. */
  readonly jumps: readonly LayerPlace<L>[];
  readonly chain: LayerChain<L>;
}

/** The setters of each name of one chain, in the order their layers were made. */
export class LayerChain<L> {
  readonly #setters = new Map<string, LayerPlace<L>[]>();

  add(place: LayerPlace<L>, names: Iterable<string>): void {
    for (const name of names) {
      const known = this.#setters.get(name);
      if (known === undefined) {
        this.#setters.set(name, [place]);
      } else {
        known.push(place);
      }
    }
  }

  setters(name: string): readonly LayerPlace<L>[] {
    return this.#setters.get(name) ?? [];
  }
}

/** The place of a new layer over `below` (undefined at the bottom of a chain). */
export function placeOver<L>(
  layer: L,
  below: LayerPlace<L> | undefined,
  isConditional: boolean,
): LayerPlace<L> {
  // jumps[k] is 2^k layers down: the layer 2^(k-1) below the one 2^(k-1) below.
  const jumps: LayerPlace<L>[] = [];
  let next = below;
  for (let k = 0; next !== undefined; k += 1) {
    jumps.push(next);
    next = next.jumps[k];
  }
  const depth = (below?.depth ?? -1) + 1;
  const conditionals = (below?.conditionals ?? 0) + (isConditional ? 1 : 0);
  const chain = below?.chain ?? new LayerChain<L>();
  return { layer, depth, conditionals, jumps, chain };
}

/** The layer `depth` levels from the bottom on the way down from `place`, if any. */
function ancestorAt<L>(place: LayerPlace<L>, depth: number): LayerPlace<L> | undefined {
  let at: LayerPlace<L> | undefined = place;
  for (let k = place.jumps.length - 1; at !== undefined && k >= 0; k -= 1) {
    const jump: LayerPlace<L> | undefined = at.jumps[k];
    if (jump !== undefined && jump.depth >= depth) {
      at = jump;
    }
  }
  return at?.depth === depth ? at : undefined;
}

/** The nearest layer at or below `place` that sets `name`, by its setters (above). */
export function nearestSetter<L>(place: LayerPlace<L>, name: string): LayerPlace<L> | undefined {
  let found: LayerPlace<L> | undefined;
  for (const setter of place.chain.setters(name)) {
    const isCloser = setter.depth <= place.depth && setter.depth > (found?.depth ?? -1);
    if (isCloser && ancestorAt(place, setter.depth) === setter) {
      found = setter;
    }
  }
  return found;
}
