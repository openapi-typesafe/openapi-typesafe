/**
 * The names that the earlier texts of one shell leave for a later text (the items of a CI job,
 * the steps that write `$GITHUB_ENV`), kept as layers: each text adds only the names it sets
 * itself and refers to the layer before it, so a job of N items costs N layers, not N maps that
 * each copy the names of all the items before.
 */

/** One name as a text leaves it at its end. */
export interface LeftName {
  readonly name: string;
  /** The value texts that may be the name's, or undefined where the run gives the value. */
  readonly values: readonly string[] | undefined;
  /** Whether the text's sets give the whole value: the value before the text does not stay. */
  readonly isWhole: boolean;
}

/** The names the texts of a shell left, up to one of them. */
export class PriorNames {
  /** Whether no text of the shell left a name. */
  readonly isEmpty: boolean;
  private readonly own: ReadonlyMap<string, LeftName>;
  private readonly before: PriorNames | undefined;
  /** Names looked up from this layer, with what the layers before it gave. */
  private readonly found = new Map<string, LeftName | undefined>();

  private constructor(own: ReadonlyMap<string, LeftName>, before: PriorNames | undefined) {
    this.own = own;
    this.before = before;
    this.isEmpty = own.size === 0 && (before === undefined || before.isEmpty);
  }

  /** The names after a text that leaves `own`, over those `before` holds. */
  static after(own: ReadonlyMap<string, LeftName>, before?: PriorNames): PriorNames {
    return own.size === 0 && before !== undefined ? before : new PriorNames(own, before);
  }

  /**
   * A name as the last text that left it left it. The walk back stops at a layer that a lookup
   * of the name passed already, so the texts of a job that each read a name cost one step each.
   */
  get(name: string): LeftName | undefined {
    let found: LeftName | undefined;
    for (let layer: PriorNames | undefined = this; layer !== undefined; layer = layer.before) {
      found = layer.own.get(name);
      if (found !== undefined || layer.found.has(name)) {
        found ??= layer.found.get(name);
        break;
      }
    }
    this.found.set(name, found);
    return found;
  }
}

/** What the earlier texts of a shell leave at a text's start, and whether one changed folder. */
export interface PriorShell {
  /** The names they left, or undefined where one ran code that may set any name. */
  readonly names: PriorNames | undefined;
  readonly isFolderChanged: boolean;
  /**
   * False where the values of the shell's start may stay beside those the earlier texts left
   * (a CI step's own `env` and what `$GITHUB_ENV` passed it): a name may have either value.
   */
  readonly isSure?: boolean;
}
