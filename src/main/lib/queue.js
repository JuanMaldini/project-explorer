/**
 * Bounded parallelism, shared by thumbnail generation and path checking.
 *
 * Both walk the same disks — often a network share — so they must not be
 * allowed to fire dozens of requests at once. A single small pool keeps the
 * link responsive and the first paint fast.
 */
export const createQueue = ({ concurrency = 4 } = {}) => {
  let running = 0;
  let generation = 0;
  const waiting = [];

  const drain = () => {
    while (running < concurrency && waiting.length) {
      waiting.shift()();
    }
  };

  const run = (task, { priority = false } = {}) =>
    new Promise((resolve, reject) => {
      const startedAt = generation;

      const start = async () => {
        // Work queued before a cancel() is dropped rather than done in vain.
        if (startedAt !== generation) {
          resolve(undefined);
          return;
        }

        running += 1;
        try {
          resolve(await task());
        } catch (err) {
          reject(err);
        } finally {
          running -= 1;
          drain();
        }
      };

      // Priority work (what the user is looking at) jumps the queue.
      if (priority) waiting.unshift(start);
      else waiting.push(start);

      drain();
    });

  /** Drops everything still waiting; work already in flight finishes. */
  const cancelPending = () => {
    generation += 1;
    waiting.length = 0;
  };

  return { run, cancelPending, get pending() { return waiting.length; } };
};
