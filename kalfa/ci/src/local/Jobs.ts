/** Each job starts with Git's files, even if the preceding job rewrote every one. */
import { CommitId } from "@kalfa/git/CommitId";
import { Effect, FileSystem, Predicate, Schema, Stream } from "effect";
import { ChildProcess } from "effect/process";

import type { JobName } from "../Build.ts";
import type { HostOptions } from "./LocalBuildHost.ts";
import { failure, type Request, type Store } from "./Store.ts";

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
        stdout: "ignore",
        stderr: "ignore",
      });
      const cancellation = Effect.gen(function* () {
        while (!(yield* store.canceling(request))) yield* Effect.sleep(options.poll);
      });
      // A queued request alone says nothing about why this child exited.
      const status = yield* Effect.raceFirst(child.exitStatus, cancellation);
      if (status !== undefined) return yield* store.record(request, name, status);
      yield* child.kill();
      return yield* store.record(request, name, yield* child.exitStatus, true);
    }, Effect.scoped);

    if (!request.jobs.every((name) => options.commands.has(name)))
      return yield* failure("UnknownJob");
    for (const name of request.jobs) {
      if (!(yield* store.beforeJob(request)) || !(yield* job(name))) break;
    }
  },
  Effect.catchTag("PlatformError", () => failure("ProcessFailed")),
);
