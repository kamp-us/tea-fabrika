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
import { Cause, Duration, Effect, Option, Schema, Stream } from "effect";
import { Socket, SocketServer } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { resuming } from "./AgentsResume.ts";
import { askProject, serveAgents } from "./AgentsSocket.ts";

/** What this process knows that nobody else may: every prompt, every answer and which harness ran. */
const bookOf = Effect.fnUntraced(
  function* (folder: string) {
    const db = yield* Effect.acquireRelease(
      Effect.try(() => new DatabaseSync(join(folder, "agents.db"), { timeout: 5000 })),
      (db) => Effect.sync(() => db.close()),
    );
    return yield* Ledger.pipe(Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(db))));
  },
  Effect.mapError(() => new NoBook()),
);
/** Its own file cannot be used: another program holds it, it is no database, or this account may not write it. */
class NoBook extends Schema.TaggedError<NoBook>()("NoBook", {}) {}

/** What this computer gives a session. Its files come from what the project saved for it, so `fill` is made over the project's answers. */
export interface AgentsLocal extends Omit<Mac.Local, "fill"> {
  readonly fill: (files: {
    readonly of: (
      session: Mac.Origin,
    ) => ReturnType<Effect.Success<ReturnType<typeof askProject>>["files"]>;
  }) => Mac.Local["fill"];
}
type Turns = Mac.Host<ReturnType<typeof roleOf>, string>;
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
 *
 * The caller sees to two things first. It holds a lock, so that one process at a time opens this folder: a second one would take over
 * the first one's socket. And its umask is 077 (`process.umask(0o077)`), or the socket is not private and this refuses to start.
 */
export const agentsProcess = Effect.fnUntraced(function* (
  folder: string,
  { fill, ...local }: AgentsLocal,
  {
    failure,
    other,
    away,
    stuck,
    waits: { over = "1 minute", ...waits } = {},
  }: {
    /** Hears privately why something did not go on. The cause may hold a prompt. */
    readonly failure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>;
    /** The project runs another build, so it answers nothing until one of the two is started again. */
    readonly other: Effect.Effect<void>;
    /** The project does not run, so every prompt waits. It runs once, and again only after the project was there in between. */
    readonly away: Effect.Effect<void>;
    /** The project runs, and a call to it gets no answer for a minute. It runs once for as long as that goes on. */
    readonly stuck: Effect.Effect<void>;
    /** `over` is how often it asks which agents left for good. The other two are of the turns. */
    readonly waits?: Turns["waits"] & { readonly over?: Duration.Input };
  },
) {
  const book = yield* bookOf(folder);
  const project = yield* askProject(other, away, stuck).pipe(
    Effect.provideServiceEffect(Socket.Socket, dial(folder, sockets.project)),
  );
  const agents = yield* Mac.makeApart(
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
      waits,
    },
    { ...local, fill: fill({ of: ({ start, work }) => project.files({ start, work }) }) },
    project,
  );
  const { provider, issue, takeUp, stopOver } = agents;
  // Before anybody can ask. A request that came first would go through the whole book without it, and then a prompt that waits for
  // its session to be opened again is refused for good. It reads this book alone, and asks the project beside.
  yield* takeUp;
  /** One program in an agent's home. It ends when whoever asked for it goes away. */
  const read = Effect.fnUntraced(
    function* ({
      origin,
      command,
      limit: { bytes, milliseconds },
      stdin,
    }: Parameters<Parameters<typeof serveAgents>[0]["read"]>[0]) {
      const home = yield* agents.home(origin);
      const limit = { bytes, time: Duration.millis(milliseconds) };
      const printed = yield* home.read(command, limit, stdin ? Stream.make(stdin) : undefined);
      return { _tag: "printed", bytes: printed } as const;
    },
    Effect.catchTag("ContainerRefused", (refused) =>
      Effect.as(failure(Cause.fail(refused)), {
        _tag: "refused",
        reason: refused.reason,
      } as const),
    ),
  );
  const resume = resuming({ ...agents, summoned: project.summoned });
  yield* serveAgents(
    {
      call: provider.call,
      retire: ({ start, how }) => provider.retire(start, how),
      issue: ({ origin, request }) => issue(origin, request),
      resume: ({ reference }) => resume(reference),
      home: (origin) =>
        Effect.map(agents.home(origin), ({ folder, scratch }) => ({ folder, scratch })),
      read,
      outcome: ({ reference }) => Effect.map(agents.outcome(reference), Option.fromUndefinedOr),
      said: ({ reference }) => Effect.map(agents.said(reference), Option.fromUndefinedOr),
    },
    failure,
  ).pipe(Effect.provideServiceEffect(SocketServer.SocketServer, listen(folder, sockets.agents)));
  // The project says once that an agent left, and may die before that arrives.
  yield* stopOver.pipe(Effect.andThen(Effect.sleep(over)), Effect.forever, Effect.forkScoped);
});
