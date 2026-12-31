import type { PointerSegment } from "../../../domain/openapi/json-pointer.js";
import { isKnownEmpty, NO_BASE_SCHEMAS, UnreadParts } from "./base-parts.js";
import type { BasePart, BaseParts } from "./base-types.js";
import { KeywordHolders, type Sibling } from "./keyword-holders.js";

/**
 * The parts of one schema with `allOf`, each of which has all the others as its bases. A list of
 * the others per part, stepped into on its own, would cost the square of the parts: 3,000 parts
 * of one array property each took seven seconds. So the parts are kept once, and a step below
 * them is read once for all of them, and only in the parts that have a schema there.
 */

/** Reads the list below one list (`partsBelow`). */
type StepBelow = (list: BaseParts) => BaseParts;

/** What holds a schema below the parts: the step's segments, and their text as a key. */
export interface Step {
  readonly segments: readonly PointerSegment[];
  readonly key: string;
}

export class SiblingParts {
  private readonly siblings: readonly Sibling[];
  private readonly byIndex: ReadonlyMap<number, BaseParts>;
  private readonly inlineCount: number;
  private readonly below = new Map<string, SiblingParts>();
  private holders: KeywordHolders | undefined;

  constructor(siblings: readonly Sibling[]) {
    this.siblings = siblings.filter(({ list }) => !isKnownEmpty(list));
    this.byIndex = new Map(this.siblings.map(({ index, list }) => [index, list]));
    this.inlineCount = this.siblings.filter(({ list }) => list.hasInline).length;
  }

  /** The bases of the part at `index`: every other part, in order. */
  except(index: number): BaseParts {
    const own = this.byIndex.get(index);
    const count = this.siblings.length - (own === undefined ? 0 : 1);
    if (count === 0) {
      return NO_BASE_SCHEMAS;
    }
    const hasInline = this.inlineCount > (own?.hasInline === true ? 1 : 0);
    return new OtherParts(this, index, hasInline);
  }

  /** The lists of every part but the one at `index`. */
  listsExcept(index: number): readonly BaseParts[] {
    return this.siblings.filter((sibling) => sibling.index !== index).map(({ list }) => list);
  }

  /** The bases below at a step for the part at `index`; its own list is not read for it alone. */
  steppedExcept(index: number, step: Step, stepBelow: StepBelow): BaseParts {
    this.holders ??= new KeywordHolders(this.siblings);
    const holding = this.holders.holding(step.segments);
    return holding.some((sibling) => sibling.index !== index)
      ? this.stepped(holding, step, stepBelow).except(index)
      : NO_BASE_SCHEMAS;
  }

  /** The parts below these at a step, read once for all of them. */
  private stepped(holding: readonly Sibling[], step: Step, stepBelow: StepBelow): SiblingParts {
    const known = this.below.get(step.key);
    if (known !== undefined) {
      return known;
    }
    const below = new SiblingParts(
      holding.map(({ index, list }) => ({ index, list: stepBelow(list) })),
    );
    this.below.set(step.key, below);
    return below;
  }
}

/** The bases of one part: its siblings, listed only where a place reads them one by one. */
export class OtherParts extends UnreadParts {
  readonly hasInline: boolean;
  private readonly siblings: SiblingParts;
  private readonly index: number;
  private lists: readonly BaseParts[] | undefined;

  constructor(siblings: SiblingParts, index: number, hasInline: boolean) {
    super();
    this.siblings = siblings;
    this.index = index;
    this.hasInline = hasInline;
  }

  get items(): readonly BasePart[] {
    this.lists ??= this.siblings.listsExcept(this.index);
    return this.lists;
  }

  /** The bases below at a step: those of the same part's schema there. */
  stepped(step: Step, stepBelow: StepBelow): BaseParts {
    return this.siblings.steppedExcept(this.index, step, stepBelow);
  }
}
