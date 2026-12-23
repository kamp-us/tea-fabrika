/** The jobs' places in memory, outside every host that uses them, so they live on when a host is killed. It counts how often each job started. */
import { Start } from "@kalfa/container";
import type { CommitId } from "@kalfa/git/CommitId";
import { Effect, Fiber } from "effect";

import { type JobKey, JobRunner, type JobState, RunnerRefused } from "./JobRunner.ts";

type Ended = Extract<JobState, { _tag: "Ended" }>;
type Step = "prepare" | "run" | "look" | "stop" | "remove" | "left";
/** Just before a call does its work, or after it and before its caller knows. */
export type Moment = `${"before" | "after"} ${Step}`;

interface Place {
  readonly key: JobKey;
  start?: Start;
  state: JobState;
}

export const nameOf = ({ build, job }: JobKey) => `${build} ${job}`;
export const refusal = (reason: RunnerRefused["reason"]) =>
  new RunnerRefused({ reason, detail: "drawn" });
export const ended = (status: Ended["status"], log = ""): Ended => ({
  _tag: "Ended",
  status,
  log: new TextEncoder().encode(log),
});

export const memoryRunner = (options: {
  /** How each job ends once it may. */
  readonly ending: (key: JobKey) => Ended;
  /** How a job ends that was asked to. Without it a signal ends it. */
  readonly stopping?: Ended;
  /** The commit a place says it has. */
  readonly checkout?: (commit: CommitId) => CommitId;
  /** Runs around each call. A refusal here is the call's answer. */
  readonly around?: (moment: Moment, key?: JobKey) => Effect.Effect<void, RunnerRefused>;
  /** A job that goes on after it was asked to end. */
  readonly stubborn?: boolean;
}) => {
  const places = new Map<string, Place>();
  const starts = new Map<string, number>();
  const calls: Array<{ readonly step: Step; readonly key?: JobKey }> = [];
  let made = 0;
  const step = <A>(name: Step, key: JobKey | undefined, body: () => A | RunnerRefused) =>
    Effect.gen(function* () {
      calls.push({ step: name, ...(key && { key }) });
      yield* options.around?.(`before ${name}`, key) ?? Effect.void;
      const answer = body();
      if (answer instanceof RunnerRefused) return yield* answer;
      yield* options.around?.(`after ${name}`, key) ?? Effect.void;
      return answer;
    });
  /** The place of this start. Another start's job is gone. */
  const at = (key: JobKey, start: Start) => {
    const place = places.get(nameOf(key));
    return place?.start === start ? place : undefined;
  };
  const runner = JobRunner.of({
    prepare: (key, commit) =>
      Effect.andThen(
        // A host that is killed in the middle leaves this.
        Effect.sync(() => places.set(nameOf(key), { key, state: { _tag: "Idle" } })),
        step("prepare", key, () => {
          const start = Start.make(`kalfa_${(++made).toString(16).padStart(32, "0")}`);
          places.set(nameOf(key), { key, start, state: { _tag: "Idle" } });
          return { start, actual: options.checkout?.(commit) ?? commit };
        }),
      ),
    run: (key, start) =>
      step("run", key, () => {
        const place = at(key, start);
        if (place?.state._tag !== "Idle") return refusal("failed");
        starts.set(nameOf(key), (starts.get(nameOf(key)) ?? 0) + 1);
        place.state = { _tag: "Running" };
        return undefined;
      }),
    look: (key, start) =>
      step("look", key, (): JobState => at(key, start)?.state ?? { _tag: "Gone" }),
    stop: (key, start) =>
      step("stop", key, () => {
        const place = at(key, start);
        if (place?.state._tag === "Running" && !options.stubborn)
          place.state =
            options.stopping ?? ended({ _tag: "Signaled", signal: "SIGTERM" }, "stopped");
        return undefined;
      }),
    remove: (key) => step("remove", key, () => void places.delete(nameOf(key))),
    left: step("left", undefined, () => [...places.values()].map(({ key }) => key)),
  });
  return {
    runner,
    places,
    starts,
    calls,
    /** Every job that runs ends now, but for this one. */
    finish: (but?: JobKey["job"]) => {
      for (const place of places.values())
        if (place.state._tag === "Running" && place.key.job !== but)
          place.state = options.ending(place.key);
    },
    /** The computer restarts: every start is over. */
    restart: () => {
      for (const place of places.values()) delete place.start;
    },
  };
};

/** A host in a process of its own, as far as a test can tell: it ends in the middle of the call it is killed in, and does nothing after. */
export const killable = <A, E, R>(host: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.forkScoped(host), (fiber) => ({ fiber, kill: Fiber.interrupt(fiber) }));
