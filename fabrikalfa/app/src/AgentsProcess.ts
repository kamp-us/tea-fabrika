/**
 * The agents process: it runs the turns of a project's agents, and goes on while the project is down. It has no row of the project
 * and asks for each one over the project's socket.
 */
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import * as Mac from "@kalfa/agents/mac";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { dial, listen } from "@kalfa/os/socket";
import { Program } from "@kalfa/program";
import { type Cause, Effect } from "effect";
import { Socket, SocketServer } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { askProject, serveAgents } from "./AgentsSocket.ts";

/** What this process knows that nobody else may: every prompt, every answer and which harness ran. */
const bookOf = Effect.fnUntraced(function* (folder: string) {
  const db = yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(join(folder, "agents.db"), { timeout: 5000 })),
    (db) => Effect.sync(() => db.close()),
  );
  return yield* Ledger.pipe(Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(db))));
});

/** No agent is given a tool of the project yet, so its role is a program without any. */
const roleOf = (role: string) =>
  Program.make(role, {
    args: {},
    inputs: {},
    outputs: {},
    events: {},
    startup: { actions: [] },
    needs: [],
  });

/**
 * Opens it in the project's folder, for as long as the scope. The containers and what starts a harness are the caller's, once for
 * the process. It needs no open project: until there is one, a prompt waits.
 */
export const agentsProcess = Effect.fnUntraced(function* (
  folder: string,
  local: Mac.Local,
  {
    failure,
    other,
  }: {
    /** Hears privately why something did not go on. The cause may hold a prompt. */
    readonly failure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>;
    /** The project runs another build, so it answers nothing until one of the two is started again. */
    readonly other: Effect.Effect<void>;
  },
) {
  const book = yield* bookOf(folder);
  const project = yield* askProject(other).pipe(
    Effect.provideServiceEffect(Socket.Socket, dial(folder, sockets.project)),
  );
  const { provider, issue } = yield* Mac.makeApart(
    book,
    {
      lookup: project.lookup,
      // The project says who may, as `allowed`, also before a look. This side has nothing to add.
      authorize: ({ work }) => Effect.succeed(work),
      look: ({ work }) => Effect.succeed(work),
      open: ({ work }) => ({
        permissions: { _tag: "reject" },
        declaration: roleOf(work.role),
        caller: {
          sender: work.agent,
          check: () => Effect.succeed(true),
          send: () => Effect.void,
        },
      }),
      transport: () => Effect.succeed([]),
      send: (receipt, message) => project.send({ receipt, message }),
      failure,
      project,
    },
    local,
    project,
  );
  yield* serveAgents(
    {
      call: provider.call,
      retire: ({ start, how }) => provider.retire(start, how),
      issue: ({ origin, request }) => issue(origin, request),
      resume: () => Effect.fail("not built yet"),
    },
    failure,
  ).pipe(Effect.provideServiceEffect(SocketServer.SocketServer, listen(folder, sockets.agents)));
});
