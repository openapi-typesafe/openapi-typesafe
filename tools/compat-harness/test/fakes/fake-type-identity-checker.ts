import type {
  CheckedText,
  TypeDifferences,
  TypeIdentityChecker,
} from "../../src/application/ports.ts";
import { HarnessError, HarnessErrorCode } from "../../src/domain/errors.ts";

const NO_DIFFERENCES: TypeDifferences = { changed: [], added: [] };

/** TypeIdentityChecker that returns scripted differences per candidate path and records its calls. */
export class FakeTypeIdentityChecker implements TypeIdentityChecker {
  readonly calls: {
    goldenPath: string;
    candidatePath: string;
    goldenText: string;
    candidateText: string;
  }[] = [];
  readonly #differences: ReadonlyMap<string, TypeDifferences>;
  readonly #stoppedCandidatePaths: ReadonlySet<string>;

  /** `stoppedCandidatePaths`: candidates whose check TypeScript cannot finish (CHECKER_LIMIT). */
  constructor(
    differencesByCandidatePath: Readonly<Record<string, Partial<TypeDifferences>>> = {},
    stoppedCandidatePaths: readonly string[] = [],
  ) {
    this.#stoppedCandidatePaths = new Set(stoppedCandidatePaths);
    this.#differences = new Map(
      Object.entries(differencesByCandidatePath).map(([path, found]) => [
        path,
        { ...NO_DIFFERENCES, ...found },
      ]),
    );
  }

  async findDifferentTypes(golden: CheckedText, candidate: CheckedText): Promise<TypeDifferences> {
    const candidatePath = candidate.path;
    this.calls.push({
      goldenPath: golden.path,
      candidatePath,
      goldenText: golden.text,
      candidateText: candidate.text,
    });
    if (this.#stoppedCandidatePaths.has(candidatePath)) {
      throw new HarnessError(
        HarnessErrorCode.CheckerLimit,
        `TypeScript stopped on ${candidatePath}`,
      );
    }
    return this.#differences.get(candidatePath) ?? NO_DIFFERENCES;
  }
}
