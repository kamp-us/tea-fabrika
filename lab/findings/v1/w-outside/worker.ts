/**
 * A fake worker, outside the process. Its memory is this module, so it survives every restart of the process in a
 * test. It counts actual executions apart from answers given from memory.
 *
 * Two kinds. One remembers request ids: a second request with an id it has seen is answered from memory and the work
 * does not run again. The other remembers nothing between requests.
 */
export type Result = { readonly size: number };
type Point = "before" | "accepted" | "done";

const never = new Promise<never>(() => {});
const fresh = () => ({
  /** Does the worker remember request ids? */
  remembers: true,
  /** How often the work really ran. */
  executions: 0,
  /** How often an answer came from memory. */
  saved: 0,
  /** Every request that reached the worker, by request id. */
  arrived: [] as Array<string>,
  /** Jobs the worker was told to stop. A worker that remembers keeps them. The other knows only work in flight. */
  stopped: new Set<number>(),
  /** Work in flight, by job. */
  flying: new Map<number, { stop: () => void }>(),
  memory: new Map<string, Promise<Result>>(),
  /** The line is cut here once: the caller never hears back, as if the process died at this point. */
  cut: undefined as Point | undefined,
  /** Called when the line is cut. */
  onCut: () => {},
  /** Held before the worker accepts. */
  door: undefined as Promise<void> | undefined,
  /** Held while the work runs. */
  hold: undefined as Promise<void> | undefined,
  size: 100,
});
export const worker = fresh();
export const reset = () => Object.assign(worker, fresh());

const cutAt = (point: Point) => {
  if (worker.cut !== point) return false;
  worker.cut = undefined;
  worker.onCut();
  return true;
};

/** Asks the worker to do a job, and waits for its result. `Stopped` is thrown for work that was stopped. */
export const submit = async (request: string, job: number): Promise<Result> => {
  if (worker.door !== undefined) await worker.door;
  if (cutAt("before")) return never;
  worker.arrived.push(request);
  const known = worker.remembers ? worker.memory.get(request) : undefined;
  let work: Promise<Result>;
  if (known !== undefined) {
    worker.saved++;
    work = known;
  } else if (worker.remembers && worker.stopped.has(job)) {
    work = Promise.reject(new Error("Stopped"));
  } else {
    worker.executions++;
    work = new Promise<Result>((resolve, reject) => {
      worker.flying.set(job, { stop: () => reject(new Error("Stopped")) });
      void (worker.hold ?? Promise.resolve()).then(() => resolve({ size: worker.size }));
    });
    if (worker.remembers) worker.memory.set(request, work);
  }
  work.catch(() => {});
  if (cutAt("accepted")) return never;
  const result = await work;
  if (cutAt("done")) return never;
  return result;
};

/** Tells the worker to stop a job. Work in flight ends as `Stopped`. Work that is done is not undone. */
export const stop = async (job: number): Promise<void> => {
  if (worker.remembers) worker.stopped.add(job);
  worker.flying.get(job)?.stop();
};
