/**
 * The worker as a service. The program asks for it, and the `Layer` given when the program is opened says which
 * worker it is. `real` is the lab's fake worker outside the process, the one with the recorder. `silent` and
 * `pretend` send nothing: the first never answers, the second answers with a made-up result.
 */
import { Context, Layer } from "effect";

import { stop, submit, type Result } from "../../w-outside/worker.ts";

export class Worker extends Context.Service<
  Worker,
  {
    readonly submit: (request: string, job: number) => Promise<Result>;
    readonly stop: (job: number) => Promise<void>;
  }
>()("lab/x/outside-service/Worker") {}

export const real = Layer.succeed(Worker, { submit, stop });

/** What the workers that send nothing were asked. */
export const quiet = { asked: [] as Array<string>, stopped: [] as Array<number> };
const note = (job: number) => Promise.resolve(void quiet.stopped.push(job));
/** Sends nothing and never answers: the job stays `running` in the preview. */
export const silent = Layer.succeed(Worker, {
  submit: (request) => (quiet.asked.push(request), new Promise<never>(() => {})),
  stop: note,
});
/** Sends nothing and says the work is done, with a size no real work gives. */
export const pretend = Layer.succeed(Worker, {
  submit: (request) => (quiet.asked.push(request), Promise.resolve({ size: 0 })),
  stop: note,
});
