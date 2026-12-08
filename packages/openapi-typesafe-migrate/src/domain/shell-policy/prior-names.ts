/**
 * The names that the earlier texts of one shell leave for a later text (the items of a CI job,
 * the steps that write `$GITHUB_ENV`), kept as layers: each text adds only the names it sets
 * itself and refers to the layer before it, so a job of N items costs N layers, not N maps that
 * each copy the names of all the items before.
 */

const NO_NAMES: ReadonlySet<string> = new Set();
const NO_RULE = (_name: string): boolean => false;

/** One name as a text leaves it at its end. */
export interface LeftName {
  readonly name: string;
  /** The value texts that may be the name's, or undefined where the run gives the value. */
  readonly values: readonly string[] | undefined;
  /** Whether the text's sets give the whole value: the value before the text does not stay. */
  readonly isWhole: boolean;
}

/** The names a text leaves at its end: a map, or layers over a file it sources. */
export interface EffectNames {
  get(name: string): LeftName | undefined;
  keys(): Iterable<string>;
}

/**
 * What a text leaves that sources one file on every path in its own shell: the names the text
 * itself sets, worked out by its reach (`own`, which may leave a name out), over the names of the
 * file, which nothing in the text changes. So a chain of files that each source the next keeps
 * one layer per file, not a map per file that copies the names of all the files below.
 */
export class LayeredEffect implements EffectNames {
  private readonly own: ReadonlyMap<string, LeftName>;
  /** The names the text sets, whose ends `own` gives, also where it leaves them out. */
  private readonly read: ReadonlySet<string>;
  private readonly below: EffectNames;
  private allKeys: ReadonlySet<string> | undefined;

  constructor(own: ReadonlyMap<string, LeftName>, read: ReadonlySet<string>, below: EffectNames) {
    this.own = own;
    this.read = read;
    this.below = below;
  }

  get(name: string): LeftName | undefined {
    return this.read.has(name) ? this.own.get(name) : this.below.get(name);
  }

  keys(): Iterable<string> {
    this.allKeys ??= new Set([...this.own.keys(), ...this.below.keys()]);
    return this.allKeys;
  }
}

/** The names of an effect as one map (a CI item's layer of PriorNames). */
export const effectMap = (effect: EffectNames): ReadonlyMap<string, LeftName> =>
  new Map(
    [...effect.keys()].flatMap((name) => {
      const left = effect.get(name);
      return left === undefined ? [] : [[name, left] as const];
    }),
  );

/** The names the texts of a shell left, up to one of them. */
export class PriorNames {
  /** Whether no text of the shell left a name. */
  readonly isEmpty: boolean;
  private readonly own: ReadonlyMap<string, LeftName>;
  private readonly before: PriorNames | undefined;
  /** Names the layers before do not give here: the shell's own start sets them, which wins. */
  private readonly hidden: ReadonlySet<string>;
  /** Names looked up from this layer, with what the layers before it gave. */
  private readonly found = new Map<string, LeftName | undefined>();
  /** The names besides `own` this layer sets to a value the run gives, by a rule. */
  private readonly isWritten: (name: string) => boolean;

  private constructor(
    own: ReadonlyMap<string, LeftName>,
    before: PriorNames | undefined,
    hidden: ReadonlySet<string> = NO_NAMES,
    isWritten: (name: string) => boolean = NO_RULE,
  ) {
    this.own = own;
    this.before = before;
    this.hidden = hidden;
    this.isWritten = isWritten;
    const isOwnEmpty = own.size === 0 && isWritten === NO_RULE;
    this.isEmpty = isOwnEmpty && (before === undefined || before.isEmpty);
  }

  /** The names after a text that leaves `own`, over those `before` holds. */
  static after(own: ReadonlyMap<string, LeftName>, before?: PriorNames): PriorNames {
    return own.size === 0 && before !== undefined ? before : new PriorNames(own, before);
  }

  /**
   * The names after code that sets the names a rule matches to values the run gives (an action
   * that writes `JAVA_HOME_<major>_<arch>`, code the tool does not read that may set any name),
   * over those `before` holds.
   */
  static afterRule(isWritten: (name: string) => boolean, before?: PriorNames): PriorNames {
    return new PriorNames(new Map(), before, NO_NAMES, isWritten);
  }

  /**
   * The names of `before` but `hidden`, which the shell's own start sets (a GitHub step's
   * `env`, which wins over what `$GITHUB_ENV` passed it).
   */
  static without(before: PriorNames, hidden: ReadonlySet<string>): PriorNames {
    return hidden.size === 0 ? before : new PriorNames(new Map(), before, hidden);
  }

  /**
   * A name as the last text that left it left it. The walk back stops at a layer that a lookup
   * of the name passed already, so the texts of a job that each read a name cost one step each.
   */
  get(name: string): LeftName | undefined {
    let found: LeftName | undefined;
    for (let layer: PriorNames | undefined = this; layer !== undefined; layer = layer.before) {
      found =
        layer.own.get(name) ??
        (layer.isWritten(name) ? { name, values: undefined, isWhole: true } : undefined);
      if (layer.hidden.has(name)) {
        break;
      }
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
