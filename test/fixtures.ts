import { it as base } from "vitest";

type Deferred = {
  promise: Promise<void>;
  resolve: () => void;
  reject: (reason: unknown) => void;
};

export type AsyncWork = {
  deferred: () => Deferred;
  track: <T>(operation: Promise<T>) => Promise<T>;
};

// Let promise continuations run before checking that a later stage has not begun.
export const flushPromises = () =>
  new Promise<void>((resolve) => setImmediate(resolve));

export const it = base.extend<{ asyncWork: AsyncWork }>({
  asyncWork: async ({}, use) => {
    const releases: (() => void)[] = [];
    const operations: Promise<unknown>[] = [];
    const track = <T>(operation: Promise<T>) => {
      // Observe rejections immediately; tests still await the original promise.
      operations.push(operation.catch(() => undefined));
      return operation;
    };
    const deferred = (): Deferred => {
      let resolve!: () => void;
      let reject!: (reason: unknown) => void;
      const promise = new Promise<void>((fulfill, fail) => {
        resolve = fulfill;
        reject = fail;
      });
      releases.push(resolve);
      track(promise);
      return { promise, resolve, reject };
    };

    await use({ deferred, track });

    // Release every gate even if an assertion failed before the test could do so.
    releases.forEach((resolve) => resolve());
    await Promise.all(operations);
    // Rejected fan-outs can leave sibling continuations running after the parent.
    await flushPromises();
  },
});
