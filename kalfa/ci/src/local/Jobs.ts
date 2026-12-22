/** Each job starts with Git's files, even if the preceding job rewrote every one. */
import { CommitId } from "@kalfa/git/CommitId";
import { Effect, Fiber, FileSystem, Predicate, Ref, Schema, Stream } from "effect";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";

import type { JobName } from "../Build.ts";
import type { HostOptions } from "./LocalBuildHost.ts";
import { failure, type Request, type Store } from "./Store.ts";

const isInsideCharacter = (byte: number | undefined) =>
  byte !== undefined && (byte & 0xc0) === 0x80;

/** The last `bytes` bytes. A cut through a UTF-8 character, 4 bytes at most, drops what is left of it. */
const lastOf = (output: Buffer, bytes: number) => {
  if (output.length <= bytes) return output;
  let start = output.length - bytes;
  const limit = start + 3;
  while (start < limit && isInsideCharacter(output[start])) start++;
  return output.subarray(start);
};

/**
 * Reads both outputs to their end, whatever is kept, so a full pipe never blocks the job. The answer
 * gives the end of them: all of it, or what came in time. Output that failed to read has no log.
 */
const keepLog = Effect.fnUntraced(function* (
  child: ChildProcessSpawner.ChildProcessHandle,
  { logBytes, logWait }: HostOptions,
) {
  // One byte more than is kept, so the end can tell a cut from a short output.
  const kept = yield* Ref.make<Buffer | undefined>(Buffer.alloc(0));
  const read = (output: typeof child.stdout) =>
    output.pipe(
      Stream.runForEach((chunk) =>
        Ref.update(kept, (last) => last && Buffer.concat([last, chunk]).subarray(-logBytes - 1)),
      ),
      Effect.withSpan("ci.local.log"),
      // Its span names the fault. The exit still stands.
      Effect.catch(() => Ref.set(kept, undefined)),
    );
  // Each output on its own, so a fault in one never stops the reading of the other.
  const reading = yield* Effect.all([read(child.stdout), read(child.stderr)], {
    concurrency: "unbounded",
    discard: true,
  }).pipe(Effect.forkScoped({ startImmediately: true }));
  return Fiber.join(reading).pipe(
    Effect.timeoutOption(logWait),
    Effect.andThen(Ref.get(kept)),
    Effect.map((last) => (last ? { log: lastOf(last, logBytes).toString("utf8") } : {})),
  );
});

export const run = Effect.fn("ci.local.run")(
  function* (options: HostOptions, path: string, store: Store, request: Request) {
    const fs = yield* FileSystem.FileSystem;
    const env = {
      PATH: path,
      LC_ALL: "C",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_ATTR_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_NO_REPLACE_OBJECTS: "1",
    };
    const git = Effect.fnUntraced(function* (
      cwd: string,
      args: ReadonlyArray<string>,
      capture = false,
    ) {
      const child = yield* ChildProcess.make("git", ["-c", "core.hooksPath=/dev/null", ...args], {
        env,
        cwd,
        stdin: "ignore",
        stdout: capture ? "pipe" : "ignore",
        stderr: "ignore",
      });
      const output = capture ? yield* Stream.mkString(Stream.decodeText(child.stdout)) : "";
      const status = yield* child.exitStatus;
      if (!Predicate.isTagged(status, "Exited") || status.code !== 0)
        return yield* failure("CheckoutFailed");
      return output.trim();
    }, Effect.scoped);

    const job = Effect.fnUntraced(function* (name: JobName) {
      const command = options.commands.get(name);
      if (!command) return yield* failure("UnknownJob");
      const cwd = yield* fs.makeTempDirectoryScoped();
      yield* Effect.acquireRelease(
        git(options.gitDirectory, ["worktree", "add", "--detach", "--", cwd, request.commit]),
        () =>
          git(options.gitDirectory, ["worktree", "remove", "--force", "--", cwd]).pipe(
            Effect.catchTag("PlatformError", () => failure("CleanupFailed")),
            Effect.ignore,
          ),
      );
      const head = yield* git(cwd, ["rev-parse", "--verify", "HEAD"], true);
      const actual = yield* Schema.decodeUnknownEffect(CommitId)(head).pipe(
        Effect.catchTag("SchemaError", () => failure("InvalidHead")),
      );
      yield* store.verified(request, actual);
      if (!(yield* store.beforeJob(request))) return false;
      const [program, ...args] = command;
      const child = yield* ChildProcess.make(program, args, {
        cwd,
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      const log = yield* keepLog(child, options);
      const cancellation = Effect.gen(function* () {
        while (!(yield* store.canceling(request))) yield* Effect.sleep(options.poll);
      });
      // A queued request alone says nothing about why this child exited.
      const status = yield* Effect.raceFirst(child.exitStatus, cancellation);
      if (status !== undefined) return yield* store.record(request, name, status, yield* log);
      yield* child.kill();
      const last = yield* child.exitStatus;
      return yield* store.record(request, name, last, { ...(yield* log), stopped: true });
    }, Effect.scoped);

    if (!request.jobs.every((name) => options.commands.has(name)))
      return yield* failure("UnknownJob");
    for (const name of request.jobs) {
      if (!(yield* store.beforeJob(request)) || !(yield* job(name))) break;
    }
  },
  Effect.catchTag("PlatformError", () => failure("ProcessFailed")),
);
