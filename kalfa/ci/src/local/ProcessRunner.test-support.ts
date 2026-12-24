/**
 * Test code only: runs each job as a child of this process, in a Git worktree on this computer. A job can reach here whatever this account can, and
 * dies with the process, so a host that starts later finds none of them.
 */
import { randomBytes } from "node:crypto";

import { Start } from "@kalfa/container";
import { CommitId } from "@kalfa/git/CommitId";
import {
  Config,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Predicate,
  Ref,
  Schema,
  Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { type JobKey, JobRunner, type JobState, RunnerRefused, type Work } from "./JobRunner.ts";
import { failure } from "./Store.ts";

const no = (detail: string) => new RunnerRefused({ reason: "failed", detail });
const checkout = (detail: string) => new RunnerRefused({ reason: "checkout", detail });

/**
 * Reads both outputs to their end, whatever is kept, so a full pipe never blocks the job. The answer gives the end of them: all of it, or what came
 * in time. Output that failed to read has no log.
 */
const keepLog = Effect.fnUntraced(function* (
  child: ChildProcessSpawner.ChildProcessHandle,
  { bytes, wait }: Work,
) {
  // One byte more than is kept, so the end can tell a cut from a short output.
  const kept = yield* Ref.make<Buffer | undefined>(Buffer.alloc(0));
  const read = (output: typeof child.stdout) =>
    output.pipe(
      Stream.runForEach((chunk) =>
        Ref.update(kept, (last) => last && Buffer.concat([last, chunk]).subarray(-bytes - 1)),
      ),
      // The exit still stands.
      Effect.catch(() => Ref.set(kept, undefined)),
    );
  // Each output on its own, so a fault in one never stops the reading of the other.
  const reading = yield* Effect.all([read(child.stdout), read(child.stderr)], {
    concurrency: "unbounded",
    discard: true,
  }).pipe(Effect.forkScoped({ startImmediately: true }));
  return Fiber.join(reading).pipe(
    Effect.timeoutOption(wait),
    Effect.andThen(Ref.get(kept)),
    Effect.map((log) => (log ? { log } : {})),
  );
});

interface Place {
  readonly start: Start;
  readonly cwd: string;
  readonly scope: Scope.Closeable;
  child?: ChildProcessSpawner.ChildProcessHandle;
  ending?: Fiber.Fiber<JobState>;
  /** Its exit is known, and what is left of its output is still read. */
  exited: boolean;
}
const GONE: JobState = { _tag: "Gone" };

export const processRunner = (
  gitDirectory: string,
): Layer.Layer<
  JobRunner,
  Effect.Error<ReturnType<typeof failure>>,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
> =>
  Layer.effect(
    JobRunner,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const all = yield* Effect.scope;
      const path = yield* Config.String("PATH").pipe(Effect.catch(() => failure("MissingPath")));
      const env = {
        PATH: path,
        LC_ALL: "C",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_ATTR_NOSYSTEM: "1",
        GIT_TERMINAL_PROMPT: "0",
        GIT_NO_REPLACE_OBJECTS: "1",
      };
      const places = new Map<string, Place>();
      const nameOf = ({ build, job }: JobKey) => JSON.stringify([build, job]);
      const placeOf = (key: JobKey, start: Start) => {
        const place = places.get(nameOf(key));
        return place?.start === start ? place : undefined;
      };
      const git = Effect.fnUntraced(function* (
        cwd: string,
        args: ReadonlyArray<string>,
        capture = false,
      ) {
        const child = yield* spawner.spawn(
          ChildProcess.make("git", ["-c", "core.hooksPath=/dev/null", ...args], {
            env,
            cwd,
            stdin: "ignore",
            stdout: capture ? "pipe" : "ignore",
            stderr: "ignore",
          }),
        );
        const output = capture ? yield* Stream.mkString(Stream.decodeText(child.stdout)) : "";
        const status = yield* child.exitStatus;
        if (!Predicate.isTagged(status, "Exited") || status.code !== 0)
          return yield* checkout("git failed");
        return output.trim();
      }, Effect.scoped);
      const remove = Effect.fnUntraced(function* (key: JobKey) {
        const place = places.get(nameOf(key));
        places.delete(nameOf(key));
        if (place) yield* Scope.close(place.scope, Exit.void);
      });

      return JobRunner.of({
        prepare: Effect.fnUntraced(function* (key, commit) {
          yield* remove(key);
          const scope = yield* Scope.fork(all);
          return yield* Effect.gen(function* () {
            const cwd = yield* fs.makeTempDirectoryScoped();
            yield* Effect.acquireRelease(
              git(gitDirectory, ["worktree", "add", "--detach", "--", cwd, commit]),
              () => Effect.ignore(git(gitDirectory, ["worktree", "remove", "--force", "--", cwd])),
            );
            const head = yield* git(cwd, ["rev-parse", "--verify", "HEAD"], true);
            const actual = yield* Schema.decodeEffect(CommitId)(head);
            const start = Start.make(`kalfa_${randomBytes(16).toString("hex")}`);
            places.set(nameOf(key), { start, cwd, scope, exited: false });
            return { start, actual };
          }).pipe(
            Effect.catchTag(["PlatformError", "SchemaError"], (error) =>
              Effect.fail(checkout(error._tag)),
            ),
            Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
            Scope.provide(scope),
          );
        }),
        run: Effect.fnUntraced(function* (key, start, work) {
          const place = placeOf(key, start);
          if (!place || place.ending) return yield* no("no place, or a job was started before");
          const [program, ...args] = work.command;
          yield* Effect.gen(function* () {
            const child = yield* spawner.spawn(
              ChildProcess.make(program, args, {
                cwd: place.cwd,
                env,
                stdin: "ignore",
                stdout: "pipe",
                stderr: "pipe",
              }),
            );
            const log = yield* keepLog(child, work);
            place.child = child;
            place.ending = yield* child.exitStatus.pipe(
              Effect.tap(() => Effect.sync(() => (place.exited = true))),
              Effect.flatMap((status) =>
                Effect.map(log, (kept): JobState => ({ _tag: "Ended", status, ...kept })),
              ),
              Effect.orElseSucceed(() => GONE),
              Effect.forkScoped({ startImmediately: true }),
            );
          }).pipe(
            Scope.provide(place.scope),
            Effect.catch(
              Effect.fnUntraced(function* () {
                // Nobody can say that it did not start.
                place.ending = yield* Effect.forkIn(Effect.succeed(GONE), place.scope);
                return yield* no("the job did not start");
              }),
            ),
          );
        }),
        // The clock of a test stands still, so what already happened gets some turns to show. A job that runs gets one, to keep in step with it.
        look: Effect.fnUntraced(function* (key, start) {
          const place = placeOf(key, start);
          if (!place) return GONE;
          if (!place.ending) return { _tag: "Idle" };
          for (let turn = 0; ; turn++) {
            const exit = place.ending.pollUnsafe();
            if (exit) return Exit.isSuccess(exit) ? exit.value : GONE;
            if (turn >= (place.exited ? 10 : 1)) return { _tag: "Running" };
            yield* Effect.yieldNow;
          }
        }),
        stop: Effect.fnUntraced(function* (key, start) {
          const place = placeOf(key, start);
          if (!place?.child || !place.ending) return;
          yield* Effect.mapError(place.child.kill(), () => no("the job was not stopped"));
          yield* Fiber.await(place.ending);
        }),
        remove,
        left: Effect.sync(() => []),
      });
    }),
  );
