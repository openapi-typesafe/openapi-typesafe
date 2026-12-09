import { type EffectHashes, effectHashes, type Hash, nameHash, xorHash } from "./effect-hashes.js";
import { type LayerPlace, nearestSetter, placeOver } from "./layer-owners.js";
import type { EffectNames, LeftName } from "./prior-names.js";

/** The layers walked down before the chain's setters are asked: most names are set close. */
const SHORT_WALK = 32;

/** The layer that sets a name, and whether a conditional source lies on the way down to it. */
interface NameOwner {
  readonly layer: EffectNames;
  readonly isPartial: boolean;
}

/**
 * What a text leaves that sources one file in its own shell, where it sources no other: the
 * names the text itself sets, worked out by its reach (`own`, which may leave a name out), over
 * the names of the file, which nothing in the text changes. A file sourced on every path leaves
 * them as they are; one sourced on some paths only (`[ -n "$V" ] || . ./b.sh`) leaves each
 * partial, beside the value from before the text (ADR-048, seventeenth review). So a chain or a
 * ring of files that each source the next keeps one layer per file, not a map per file that
 * copies the names of all the files below; and its hashes (effect-hashes.ts) cost its own names.
 */
export class LayeredEffect implements EffectNames {
  private readonly own: ReadonlyMap<string, LeftName>;
  /** The names the text sets, whose ends `own` gives, also where it leaves them out. */
  private readonly read: ReadonlySet<string>;
  private readonly below: EffectNames;
  private readonly isConditional: boolean;
  /** The partial names of the file below, made once each, so each keeps one object. */
  private readonly partial = new Map<string, LeftName | undefined>();
  /** Where the layer is in its chain, for the layer that sets a name (layer-owners.ts). */
  private readonly place: LayerPlace<LayeredEffect>;
  private allKeys: ReadonlySet<string> | undefined;
  private known: EffectHashes | undefined;

  constructor(
    own: ReadonlyMap<string, LeftName>,
    read: ReadonlySet<string>,
    below: { readonly names: EffectNames; readonly isConditional: boolean },
  ) {
    this.own = own;
    this.read = read;
    this.below = below.names;
    this.isConditional = below.isConditional;
    const under = this.below instanceof LayeredEffect ? this.below.place : undefined;
    this.place = placeOver<LayeredEffect>(this, under, this.isConditional);
    this.place.chain.add(this.place, read);
  }

  /** A name as the layers leave it, from the layer that owns it (below). */
  get(name: string): LeftName | undefined {
    const { layer, isPartial } = this.ownerOf(name);
    const left = layer instanceof LayeredEffect ? layer.own.get(name) : layer.get(name);
    if (!isPartial || left === undefined) {
      return left;
    }
    if (!this.partial.has(name)) {
      this.partial.set(name, { ...left, isWhole: false });
    }
    return this.partial.get(name);
  }

  /**
   * The first layer down that sets a name (or the file at the bottom), and whether a layer on
   * the way sources conditionally: a short walk, then the chain's setters (layer-owners.ts), so
   * a chain thousands deep is not walked for each name.
   */
  private ownerOf(name: string): NameOwner {
    let layer: EffectNames = this;
    let isPartial = false;
    for (let step = 0; step < SHORT_WALK; step += 1) {
      if (!(layer instanceof LayeredEffect) || layer.read.has(name)) {
        return { layer, isPartial };
      }
      isPartial ||= layer.isConditional;
      layer = layer.below;
    }
    const setter = nearestSetter(this.place, name);
    if (setter !== undefined) {
      return { layer: setter.layer, isPartial: this.place.conditionals > setter.conditionals };
    }
    let bottom: EffectNames = this;
    for (let at = this.place.jumps.at(-1); at !== undefined; at = at.jumps.at(-1)) {
      bottom = at.layer;
    }
    const base = bottom instanceof LayeredEffect ? bottom.below : bottom;
    return { layer: base, isPartial: this.place.conditionals > 0 };
  }

  keys(): Iterable<string> {
    if (this.allKeys === undefined) {
      const all = new Set<string>();
      let layer: EffectNames = this;
      for (; layer instanceof LayeredEffect; layer = layer.below) {
        for (const name of layer.own.keys()) {
          all.add(name);
        }
      }
      for (const name of layer.keys()) {
        all.add(name);
      }
      this.allKeys = all;
    }
    return this.allKeys;
  }

  /** The hashes of the names, worked out up from the first layer below that knows its own. */
  hashes(): EffectHashes {
    const pending: LayeredEffect[] = [];
    let layer: EffectNames = this;
    for (; layer instanceof LayeredEffect && layer.known === undefined; layer = layer.below) {
      pending.push(layer);
    }
    let below =
      layer instanceof LayeredEffect ? (layer.known as EffectHashes) : effectHashes(layer);
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      next.known = next.ownHashes(below);
      below = next.known;
    }
    return below;
  }

  private ownHashes(below: EffectHashes): EffectHashes {
    let asIs: Hash = this.isConditional ? below.partial : below.asIs;
    let partial: Hash = below.partial;
    for (const name of this.read) {
      const under = this.below.get(name);
      const left = this.own.get(name);
      const underAsIs = nameHash(under, !this.isConditional && under?.isWhole === true);
      asIs = xorHash(xorHash(asIs, underAsIs), nameHash(left, left?.isWhole === true));
      partial = xorHash(xorHash(partial, nameHash(under, false)), nameHash(left, false));
    }
    return { asIs, partial };
  }
}
