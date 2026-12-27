/**
 * Searches over structures as deep as the input (a chain of copies between stages, a chain of
 * variables whose values name the next): written as generators that yield each search they
 * need and get its answer back, and run on an explicit stack here, so the call stack stays flat
 * however deep the input is.
 */

/** A search for an answer of type `T`, which yields the searches it needs. */
export type Search<T> = Generator<Search<T>, T, T>;

/** The answer of a search, found with an explicit stack of the searches under way. */
export function answerOf<T>(search: Search<T>): T {
  const stack: Search<T>[] = [search];
  let answer: T | undefined;
  for (;;) {
    const top = stack[stack.length - 1] as Search<T>;
    // The first resume of a search gives it no answer; a generator ignores that value.
    const step = top.next(answer as T);
    if (!step.done) {
      stack.push(step.value);
      answer = undefined;
      continue;
    }
    stack.pop();
    if (stack.length === 0) {
      return step.value;
    }
    answer = step.value;
  }
}
