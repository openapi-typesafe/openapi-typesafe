import { describe, expect, it } from "vitest";
import { forEachBounded, mapBounded } from "../../src/application/bounded-tasks.js";

/** Tasks that end only when the test settles them, and how many run at once at most. */
function heldTasks() {
  const settles = new Map<number, (value: string) => void>();
  let running = 0;
  let mostAtOnce = 0;
  const task = (item: number): Promise<string> => {
    running++;
    mostAtOnce = Math.max(mostAtOnce, running);
    return new Promise((resolve) => {
      settles.set(item, (value) => {
        running--;
        resolve(value);
      });
    });
  };
  return { task, settles, mostAtOnce: () => mostAtOnce };
}

/** Let the tasks that wait start their next item. */
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe("mapBounded", () => {
  it("mapBounded gives the results in the order of the items when later tasks end first", async () => {
    const held = heldTasks();

    const run = mapBounded([1, 2, 3, 4], 4, held.task);
    for (const item of [4, 3, 2, 1]) {
      held.settles.get(item)?.(`r${item}`);
      await tick();
    }

    expect(await run).toEqual(["r1", "r2", "r3", "r4"]);
  });

  it("mapBounded runs at most the limit of tasks at once, and every item", async () => {
    const held = heldTasks();

    const run = mapBounded([1, 2, 3, 4, 5], 2, held.task);
    await tick();
    expect([...held.settles.keys()]).toEqual([1, 2]);
    for (const item of [2, 1, 3, 4, 5]) {
      held.settles.get(item)?.(`r${item}`);
      await tick();
    }

    expect(await run).toEqual(["r1", "r2", "r3", "r4", "r5"]);
    expect(held.mostAtOnce()).toBe(2);
  });

  it("mapBounded gives no results and runs no task for no items", async () => {
    const held = heldTasks();

    expect(await mapBounded([], 3, held.task)).toEqual([]);
    expect(held.mostAtOnce()).toBe(0);
  });

  it("mapBounded rejects when a task rejects", async () => {
    const failing = (item: number): Promise<number> =>
      item === 2 ? Promise.reject(new Error("no read")) : Promise.resolve(item);

    await expect(mapBounded([1, 2, 3], 2, failing)).rejects.toThrow("no read");
  });
});

describe("forEachBounded", () => {
  it("forEachBounded keeps each result with its item in the order of the items", async () => {
    const held = heldTasks();
    const kept: string[] = [];

    const run = forEachBounded([1, 2, 3], 3, held.task, (item, result) => {
      kept.push(`${item}:${result}`);
    });
    for (const item of [3, 1, 2]) {
      held.settles.get(item)?.(`r${item}`);
      await tick();
    }
    await run;

    expect(kept).toEqual(["1:r1", "2:r2", "3:r3"]);
  });
});
