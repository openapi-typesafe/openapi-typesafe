/**
 * A semver range as node-semver writes it, read into its comparators, and the versions it covers.
 * The labels of a pre-release (`7.0.0-beta.1`) and of a build do not count.
 */

const RANGE_SEPARATOR = "||";
const HYPHEN = "-";
const WHITE_SPACE_RE = /\s+/;
/** node-semver allows white space between an operator and its version: `>= 1.2.3`. */
const SPACED_OPERATOR_RE = /(<=|>=|<|>|=|~>|~|\^)\s+/g;
const OPERATOR = String.raw`(<=|>=|<|>|=|~>|~|\^)?`;
const VERSION_PART = String.raw`(\d+|[xX*])`;
const LABELS = String.raw`(?:-[\w.-]+)?(?:\+[\w.-]+)?`;
/** A comparator: an operator, then a version whose parts can be `x` or `*` or left out. */
const COMPARATOR_RE = new RegExp(
  String.raw`^${OPERATOR}v?${VERSION_PART}(?:\.${VERSION_PART})?(?:\.${VERSION_PART})?${LABELS}$`,
);
const NUMBER_RE = /^\d+$/;

/** The operator of a comparator; `=` where none is written. */
export type RangeOperator = "=" | "^" | "~" | "~>" | ">=" | ">" | "<=" | "<";

/** One comparator: `^0.13` is `^` with the parts 0 and 13, the ones it fixes. */
export interface Comparator {
  readonly operator: RangeOperator;
  readonly fixed: readonly number[];
}

/** Comparators that all hold: `>=1 <2`, or `1.2.3 - 2.0.0` with its two ends. */
export interface ComparatorSet {
  readonly comparators: readonly Comparator[];
}

/** A version: major, minor and patch. */
export type Version = readonly [major: number, minor: number, patch: number];

/** The versions from `from` up to `below`, which is not one of them. */
export interface VersionLine {
  readonly from: Version;
  readonly below: Version;
}

const FIRST_VERSION: Version = [0, 0, 0];
/** Above every version: the end of a line with no upper bound. */
export const NO_LIMIT: Version = [Number.POSITIVE_INFINITY, 0, 0];

function parseComparator(token: string): Comparator | undefined {
  const match = COMPARATOR_RE.exec(token);
  if (match === null) {
    return undefined;
  }
  const parts = match.slice(2);
  const end = parts.findIndex((part) => part === undefined || !NUMBER_RE.test(part));
  return {
    operator: (match[1] ?? "=") as RangeOperator,
    fixed: (end === -1 ? parts : parts.slice(0, end)).map(Number),
  };
}

function parseSet(set: string): ComparatorSet | undefined {
  const tokens = set.trim().split(WHITE_SPACE_RE);
  const comparators = tokens.filter((token) => token !== HYPHEN).map(parseComparator);
  if (!comparators.every((comparator) => comparator !== undefined) || comparators.length === 0) {
    return undefined;
  }
  const [low, high] = comparators;
  // `1.2.3 - 2.0.0` is `>=1.2.3 <=2.0.0`.
  return tokens[1] === HYPHEN && low !== undefined && high !== undefined
    ? {
        comparators: [
          { ...low, operator: ">=" },
          { ...high, operator: "<=" },
        ],
      }
    : { comparators };
}

/** The alternatives of a range (`^6 || ^7`), or undefined when the text is not a semver range. */
export function parseRange(text: string): ComparatorSet[] | undefined {
  const sets = text.replace(SPACED_OPERATOR_RE, "$1").split(RANGE_SEPARATOR).map(parseSet);
  return sets.every((set) => set !== undefined) ? sets : undefined;
}

const isBefore = (one: Version, other: Version): boolean => {
  const index = one.findIndex((part, at) => part !== other[at]);
  return index !== -1 && (one[index] as number) < (other[index] as number);
};

const floorOf = ([major = 0, minor = 0, patch = 0]: readonly number[]): Version => [
  major,
  minor,
  patch,
];

/** The first version after all those that start with `parts`: 0.14.0 after `0.13`. */
const after = (parts: readonly number[]): Version =>
  parts.length === 0 ? NO_LIMIT : floorOf([...parts.slice(0, -1), (parts.at(-1) as number) + 1]);

/** The parts a caret holds: up to the first that is not 0 (`^0.13.1` stays in 0.13). */
function caretParts(fixed: readonly number[]): readonly number[] {
  const index = fixed.findIndex((part) => part !== 0);
  return index === -1 ? fixed : fixed.slice(0, index + 1);
}

const MINOR_PARTS = 2;

/** The versions one comparator covers. */
function lineOf({ operator, fixed }: Comparator): VersionLine {
  switch (operator) {
    case "=":
      return { from: floorOf(fixed), below: after(fixed) };
    case "^":
      return { from: floorOf(fixed), below: after(caretParts(fixed)) };
    case "~":
    case "~>":
      return { from: floorOf(fixed), below: after(fixed.slice(0, MINOR_PARTS)) };
    case ">=":
      return { from: floorOf(fixed), below: NO_LIMIT };
    case ">":
      return { from: after(fixed), below: NO_LIMIT };
    case "<=":
      return { from: FIRST_VERSION, below: after(fixed) };
    case "<":
      return { from: FIRST_VERSION, below: floorOf(fixed) };
  }
}

const later = (one: Version, other: Version): Version => (isBefore(one, other) ? other : one);
const earlier = (one: Version, other: Version): Version => (isBefore(one, other) ? one : other);

/** Whether some version of `line` is in the range. */
export const overlaps = (range: readonly ComparatorSet[], line: VersionLine): boolean =>
  range.some(({ comparators }) => {
    const lines = [line, ...comparators.map(lineOf)];
    const from = lines.map((one) => one.from).reduce(later);
    const below = lines.map((one) => one.below).reduce(earlier);
    return isBefore(from, below);
  });
