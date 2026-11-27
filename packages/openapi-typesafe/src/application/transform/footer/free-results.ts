/**
 * Results of the evaluator that expanded no reference, kept by the type node they were computed
 * for and by depth. Only a reference spends the evaluator's budget (`TypeEvaluator.reference`),
 * so such a result does not depend on the budget left and reading it again spends none: keeping
 * it changes no answer and no budget. A result that expanded a reference is computed each time.
 */
export class FreeResults<T> {
  private readonly shallow = new WeakMap<object, T>();
  private readonly deep = new WeakMap<object, T>();
  private readonly spent: () => number;

  /** `spent` counts the references the evaluator has expanded so far. */
  constructor(spent: () => number) {
    this.spent = spent;
  }

  /** The kept result of the node, or the computed one, kept where it expanded no reference. */
  read(node: object, isDeep: boolean, compute: () => T): T {
    const results = isDeep ? this.deep : this.shallow;
    const known = results.get(node);
    if (known !== undefined) {
      return known;
    }
    const before = this.spent();
    const result = compute();
    if (this.spent() === before) {
      results.set(node, result);
    }
    return result;
  }
}
