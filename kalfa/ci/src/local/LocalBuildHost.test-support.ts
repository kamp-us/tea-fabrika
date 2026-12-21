import { DatabaseSync } from "node:sqlite";

import { Commit, Signature } from "@kalfa/git/Commit";
import type { CommitId } from "@kalfa/git/CommitId";
import { NoSuchCommit, Repository, UnreadableCommit } from "@kalfa/git/Repository";
import { TreeId } from "@kalfa/git/Tree";
import { fromNodeSqlite, type Database } from "@kalfa/ledger/sqlite";
import { Duration, Effect, FileSystem, Layer, PlatformError, Sink, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner as Process } from "effect/process";

import type { JobName } from "../Build.ts";
import { toJob } from "../BuildHost.test-support.ts";
import * as Local from "./index.ts";

const writer = new Signature({ name: "", email: "", at: { seconds: 1, offset: "+0000" } });
export const poll = Duration.seconds(1);

export const client = (database: Database, held: Set<CommitId>, broken?: CommitId) =>
  Local.layer({ database, poll }).pipe(
    Layer.provide(
      Layer.mock(Repository, {
        readCommit: (id) =>
          Effect.gen(function* () {
            if (id === broken) return yield* new UnreadableCommit({ id, reason: "author" });
            if (!held.has(id)) return yield* new NoSuchCommit({ id });
            return new Commit({
              id,
              tree: TreeId.make("a".repeat(40)),
              parents: [],
              author: writer,
              committer: writer,
              message: "",
            });
          }),
      }),
    ),
  );

export const connect = (file: string) =>
  Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(file)),
    (db) => Effect.sync(() => db.close()),
  ).pipe(Effect.map(fromNodeSqlite));

export const exited = (code: number): Process.ExitStatus => ({
  _tag: "Exited",
  code: Process.ExitCode(code),
});
export const signal: Process.ExitStatus = { _tag: "Signaled", signal: "SIGTERM" };

export const platformFailure = PlatformError.systemError({
  _tag: "NotFound",
  module: "ChildProcess",
  method: "spawn",
  pathOrDescriptor: "job",
});

type Answer = {
  readonly status: Effect.Effect<Process.ExitStatus, PlatformError.PlatformError>;
  readonly kill?: () => Effect.Effect<void>;
};

export const platform = (options: {
  readonly job: (job: JobName) => Answer | undefined;
  readonly checkout?: (commit: string) => string | undefined;
}) => {
  const trees = new Map<string, string>();
  const checkouts: string[] = [];
  const removed: string[] = [];
  const calls: Array<{
    job: JobName;
    cwd: string;
    args: ReadonlyArray<string>;
    head: string | undefined;
  }> = [];
  let directories = 0;
  const spawn = Process.make(
    Effect.fnUntraced(function* (command) {
      if (!ChildProcess.isStandardCommand(command)) return yield* platformFailure;
      const args = command.args.map(String);
      const { cwd = "", env, extendEnv, shell } = command.options;
      if (
        extendEnv ||
        shell ||
        !env ||
        Object.keys(env).some(
          (key) => !["PATH", "LC_ALL", "LANG"].includes(key) && !key.startsWith("GIT_"),
        )
      )
        return yield* platformFailure;
      let text = "";
      let answer: Answer = { status: Effect.succeed(exited(0)) };
      if (command.command === "git") {
        if (env["GIT_NO_REPLACE_OBJECTS"] !== "1" || !args.includes("core.hooksPath=/dev/null"))
          return yield* platformFailure;
        if (args.includes("add") && args.includes("--detach")) {
          const commit = args.at(-1) ?? "";
          checkouts.push(commit);
          const head = options.checkout ? options.checkout(commit) : commit;
          if (!head) answer = { status: Effect.succeed(exited(1)) };
          else trees.set(args.at(-2) ?? "", head);
        } else if (args.includes("remove")) {
          const tree = args.at(-1) ?? "";
          removed.push(tree);
          trees.delete(tree);
        } else if (args.includes("rev-parse") && args.includes("HEAD")) {
          text = (trees.get(cwd) ?? "") + "\n";
        } else return yield* platformFailure;
      } else {
        const job = toJob(command.command);
        calls.push({ job, cwd, args, head: trees.get(cwd) });
        trees.set(cwd, "modified");
        const response = options.job(job);
        if (!response) return yield* platformFailure;
        answer = response;
      }
      const out = Stream.make(new TextEncoder().encode(text));
      return Process.makeHandle({
        pid: Process.ProcessId(1),
        exitStatus: answer.status,
        exitCode: Effect.die("use exitStatus"),
        kill: answer.kill ?? (() => Effect.void),
        isRunning: Effect.succeed(true),
        stdin: Sink.drain,
        stdout: out,
        stderr: Stream.empty,
        all: out,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      });
    }),
  );
  const layer = Layer.merge(
    Layer.succeed(Process.ChildProcessSpawner)(spawn),
    Layer.succeed(FileSystem.FileSystem)(
      FileSystem.makeNoop({
        makeTempDirectoryScoped: () => Effect.sync(() => `/tree-${++directories}`),
      }),
    ),
  );
  return {
    calls,
    checkouts,
    removed,
    serve: (database: Database, jobs: ReadonlyArray<JobName>) =>
      Local.serve({
        database,
        poll,
        gitDirectory: "/repo",
        commands: new Map(jobs.map((job) => [job, [job, "one argument"] as const])),
      }).pipe(Effect.provide(layer), Effect.forkScoped),
  };
};
