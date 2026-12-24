// The project's side of its agents process over its two real sockets. The project behind it is a stand-in: a Ledger in memory and an
// open that the law ends.
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Ledger } from "@kalfa/ledger";
import type { ListedHost } from "@kalfa/os/command";
import { dial } from "@kalfa/os/socket";
import { Process } from "@kalfa/program";
import { Context, Deferred, Effect, Option, Result } from "effect";
import { Socket } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { agentsHost } from "./AgentsHost.ts";
import { askProject } from "./AgentsSocket.ts";
import { project } from "./CI.test-support.ts";
import { sessionFiles } from "./SessionFiles.ts";
import { unavailable } from "./TicketHistory.ts";

/**
 * The project's side over its real socket. `takes` is whether an agent takes the answer it is offered. `briefOf` stands in for the saved
 * briefs, for an answer that they do not give here.
 */
export const world = Effect.fnUntraced(function* ({
  takes = true,
  briefOf,
}: {
  readonly takes?: boolean;
  readonly briefOf?: ReturnType<ReturnType<typeof sessionFiles>>["briefOf"];
} = {}) {
  const folder = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const path = mkdtempSync(join(tmpdir(), "host-"));
      chmodSync(path, 0o700);
      return path;
    }),
    (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
  );
  // A private socket is refused if others could reach it for a moment.
  yield* Effect.acquireRelease(
    Effect.sync(() => process.umask(0o077)),
    (old) => Effect.sync(() => process.umask(old)),
  );
  const ledger = yield* Ledger;
  const opened = yield* Deferred.make<Effect.Success<NonNullable<ListedHost["agents"]>>>();
  const whole = yield* Deferred.make<void>();
  const recorded: unknown[] = [];
  const offered: string[] = [];
  const host = {
    ledger,
    bind: () =>
      Effect.succeed({
        answer: (token: string) =>
          Effect.sync(() => {
            offered.push(token);
            return takes;
          }),
      }),
    turns: {
      own: {
        admit: () => Effect.die("not asked"),
        changed: () => Effect.die("not asked"),
        record: (report: unknown) => Effect.sync(() => void recorded.push(report)),
      },
    },
    agents: Deferred.await(opened),
    opened: Deferred.await(whole),
  } as unknown as ListedHost;
  /** The job behind every request of a step here. */
  const job = Process.Id.make(crypto.randomUUID());
  const files = sessionFiles((tx, { stream, id, ...entry }) =>
    Result.map(Result.mapError(tx.append(stream, id, entry), unavailable), () => undefined),
  )({ project, jobOf: () => Effect.succeed(job) });
  const { turns, issue } = yield* agentsHost({ folder, project }, host, {
    files: briefOf ? { ...files, briefOf } : files,
    version: "1",
    failure: () => Effect.void,
    other: Effect.void,
  });
  const ask = yield* askProject(Effect.void).pipe(
    Effect.provideServiceEffect(Socket.Socket, dial(folder, sockets.project)),
  );
  /** The project knows its agents, with this process under every name. It is not whole yet. */
  const up = (id?: typeof Process.Id.Type) =>
    Deferred.succeed(opened, {
      services: Context.make(Process, {
        whereis: () => Effect.succeed(Option.fromUndefinedOr(id && { id, program: "agent" })),
      } as unknown as Process["Service"]),
    } as never);
  /** Opens the whole project. */
  const open = (id?: typeof Process.Id.Type) =>
    Effect.andThen(up(id), Deferred.succeed(whole, undefined));
  /** Runs with the project's own Ledger. */
  const on = <A, E, R>(run: Effect.Effect<A, E, R | Ledger>) =>
    Effect.provideService(run, Ledger, ledger);
  return { folder, ledger, turns, issue, files, job, on, ask, up, open, recorded, offered };
});
