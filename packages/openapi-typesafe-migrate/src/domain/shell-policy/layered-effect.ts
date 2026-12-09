import { type EffectHashes, effectHashes, type Hash, nameHash, xorHash } from "./effect-hashes.js";
import type { EffectNames, LeftName } from "./prior-names.js";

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
  }

  /** A name as the layers leave it, read down them in a loop: a chain may be thousands deep. */
  get(name: string): LeftName | undefined {
    let layer: EffectNames = this;
    let isPartial = false;
    while (layer instanceof LayeredEffect && !layer.read.has(name)) {
      isPartial ||= layer.isConditional;
      layer = layer.below;
    }
    const left = layer instanceof LayeredEffect ? layer.own.get(name) : layer.get(name);
    if (!isPartial || left === undefined) {
      return left;
    }
    if (!this.partial.has(name)) {
      this.partial.set(name, { ...left, isWhole: false });
    }
    return this.partial.get(name);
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
