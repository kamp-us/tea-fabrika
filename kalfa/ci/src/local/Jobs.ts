/** Takes one claimed build from wherever it stands to its end. A build that a host before this one began stands where its file and its jobs' places say. */
import type { Start } from "@kalfa/container";
import { type Duration, Effect, Option, Result, Schedule } from "effect";

import type { JobName } from "../Build.ts";
import { type JobKey, JobRunner, type JobState, RunnerRefused } from "./JobRunner.ts";
import type { HostOptions } from "./LocalBuildHost.ts";
import type { Request, Store } from "./Store.ts";

const isInsideCharacter = (byte: number | undefined) =>
  byte !== undefined && (byte & 0xc0) === 0x80;

/** The last `bytes` bytes. A cut through a UTF-8 character, 4 bytes at most, drops what is left of it. */
const lastOf = (output: Uint8Array, bytes: number) => {
  if (output.length <= bytes) return output;
  let start = output.length - bytes;
  const limit = start + 3;
  while (start < limit && isInsideCharacter(output[start])) start++;
  return output.subarray(start);
};

/** Ends once the build is over, or fails with the store. `leftover` says that a place was not taken away. */
export const run = Effect.fn("ci.local.run")(function* (
  options: HostOptions,
  store: Store,
  request: Request,
  leftover: Effect.Effect<unknown>,
) {
  const runner = yield* JobRunner;
  const keyOf = (job: JobName): JobKey => ({ build: request.build, job });
  const canceled = Effect.gen(function* () {
    while (!(yield* store.canceling(request))) yield* Effect.sleep(options.poll);
  });
  /** Waits this long, or less when somebody cancels the build. */
  const pause = (time: Duration.Duration) => Effect.raceFirst(canceled, Effect.sleep(time));
  const remove = (job: JobName) =>
    Effect.andThen(runner.remove(keyOf(job)), store.removed(keyOf(job)));
  /** For a job of which nothing matters any more. */
  const discard = (job: JobName) =>
    remove(job).pipe(Effect.catchTag("RunnerRefused", () => leftover));

  /** Nothing goes on by itself. Once the build is canceled it ends, but never while its `started` job may still run. */
  const hold = Effect.fnUntraced(function* (started?: JobName) {
    yield* canceled;
    if (started)
      yield* remove(started).pipe(
        Effect.retry({
          while: (error) => error._tag === "RunnerRefused",
          schedule: Schedule.spaced(options.retry),
        }),
      );
    yield* store.stopped(request);
  });

  const end = Effect.fnUntraced(function* (
    job: JobName,
    { status, log }: Extract<JobState, { _tag: "Ended" }>,
    stopped: boolean,
  ) {
    const text = log && Buffer.from(lastOf(log, options.logBytes)).toString("utf8");
    yield* store.record(request, job, status, {
      stopped,
      ...(text === undefined ? {} : { log: text }),
    });
    yield* discard(job);
  });

  /** A place with the commit's own files, its start saved, or none when the build was canceled first. */
  const begin = Effect.fnUntraced(function* (job: JobName) {
    while (yield* store.beforeJob(request)) {
      const made = yield* Effect.result(runner.prepare(keyOf(job), request.commit));
      if (Result.isSuccess(made) && made.success.actual === request.commit) {
        yield* store.verified(request, made.success.actual);
        if (!(yield* store.launching(request, job, made.success.start))) break;
        return made.success.start;
      }
      // Not `discard`: the job stays one that never ran, and a place that is left here is taken away before the next.
      if (Result.isSuccess(made)) yield* Effect.ignore(runner.remove(keyOf(job)));
      const reason = Result.isFailure(made) ? made.failure.reason : "checkout";
      yield* store.note(request, { _tag: "NotStarted", job, reason });
      yield* pause(options.retry);
    }
    yield* discard(job);
    return undefined;
  });

  /** From a saved start on the job may have run, so only its own place says what became of it. */
  const follow = Effect.fnUntraced(function* (job: JobName, start: Start, noted: boolean) {
    const key = keyOf(job);
    const command = options.commands.get(job);
    /** What came of the last try to start it, as long as no look says that it runs. */
    let tried: Option.Option<RunnerRefused> | undefined;
    while (true) {
      const state = Option.getOrUndefined(yield* Effect.option(runner.look(key, start)));
      if (state?._tag === "Ended") return yield* end(job, state, false);
      if (yield* store.canceling(request)) {
        yield* Effect.ignore(runner.stop(key, start));
        const last = Option.getOrUndefined(yield* Effect.option(runner.look(key, start)));
        return yield* last?._tag === "Ended" ? end(job, last, true) : hold(job);
      }
      if (state?._tag === "Gone") {
        yield* store.note(request, { _tag: "ResultLost", job });
        return yield* hold(job);
      }
      if (state?._tag === "Idle") {
        if (!command) {
          yield* Effect.annotateCurrentSpan("error.type", "UnknownJob");
          return yield* hold(job);
        }
        if (!tried) {
          tried = yield* runner
            .run(key, start, { command, bytes: options.logBytes, wait: options.logWait })
            .pipe(Effect.flip, Effect.option);
          // It may have started, whatever this says.
          continue;
        }
        const reason = Option.match(tried, {
          onNone: () => "failed" as const,
          onSome: (no) => no.reason,
        });
        yield* store.note(request, { _tag: "NotStarted", job, reason });
        noted = true;
        tried = undefined;
        yield* pause(options.retry);
        continue;
      }
      if (state && noted) {
        yield* store.note(request);
        noted = false;
      }
      yield* Effect.sleep(options.poll);
    }
  });

  while (true) {
    const at = yield* store.standing(request);
    if (!at) return;
    const { job, launch, noted } = at;
    // The last job was ended by a signal, which is no verdict.
    if (!job) return yield* hold();
    if (!launch) {
      yield* store.note(request, { _tag: "ResultLost", job });
      return yield* hold(job);
    }
    if (launch.start === null && !request.jobs.every((name) => options.commands.has(name))) {
      yield* Effect.annotateCurrentSpan("error.type", "UnknownJob");
      yield* hold();
      return yield* discard(job);
    }
    const start = launch.start ?? (yield* begin(job));
    if (start) yield* follow(job, start, launch.start !== null && noted);
  }
});
