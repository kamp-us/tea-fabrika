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
import { processRunner } from "./ProcessRunner.test-support.ts";

const writer = new Signature({ name: "", email: "", at: { seconds: 1, offset: "+0000" } });
export const poll = Duration.seconds(1);

export const client = (
  database: Database,
  held: Set<CommitId>,
  broken?: CommitId,
  options: Partial<Pick<Local.ClientOptions, "account" | "poll">> = {},
) =>
  Local.layer({ database, poll, ...options }).pipe(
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

type Output = Stream.Stream<Uint8Array, PlatformError.PlatformError>;
type Answer = {
  readonly status: Effect.Effect<Process.ExitStatus, PlatformError.PlatformError>;
  readonly kill?: () => Effect.Effect<void>;
  readonly stdout?: Output;
  readonly stderr?: Output;
};

export const platform = (options: {
  readonly job: (job: JobName) => Answer | undefined;
  readonly checkout?: (commit: string) => string | undefined;
  readonly host?: Partial<Pick<Local.HostOptions, "logBytes" | "logWait" | "poll">>;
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
      // As in a real process, output that is not piped is lost.
      const { stdout, stderr } = command.options;
      const out = text
        ? Stream.make(new TextEncoder().encode(text))
        : stdout === "pipe"
          ? (answer.stdout ?? Stream.empty)
          : Stream.empty;
      const error = stderr === "pipe" ? (answer.stderr ?? Stream.empty) : Stream.empty;
      return Process.makeHandle({
        pid: Process.ProcessId(1),
        exitStatus: answer.status,
        exitCode: Effect.die("use exitStatus"),
        kill: answer.kill ?? (() => Effect.void),
        isRunning: Effect.succeed(true),
        stdin: Sink.drain,
        stdout: out,
        stderr: error,
        all: Stream.merge(out, error),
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
        commands: new Map(jobs.map((job) => [job, [job, "one argument"] as const])),
        logBytes: 1024,
        logWait: Duration.seconds(1),
        retry: Duration.seconds(30),
        ...options.host,
      }).pipe(Effect.provide(processRunner("/repo").pipe(Layer.provide(layer))), Effect.forkScoped),
  };
};
