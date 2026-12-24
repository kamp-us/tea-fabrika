import { realpath } from "node:fs/promises";
import { join } from "node:path";

import { AgentId, AgentName, Sender } from "@kalfa/identity";
import type { Ledger } from "@kalfa/ledger";
import { Context, Effect, Exit, FileSystem, Scope } from "effect";

import { connect, type Link } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { Computer, openWith, prepare } from "./node.ts";
import { version } from "./Pack.test-support.ts";
import { openPersonal } from "./Personal.ts";
import { failed } from "./ProjectFile.ts";
import { facts, setup } from "./RoomFlow.test-support.ts";
import { shared } from "./RoomFlow.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import type { Outcome } from "./RoutingLedger.ts";
import { read } from "./Send.test-support.ts";
import { SendDoor } from "./Tree.ts";

type Op = Parameters<Link["exchange"]>[0];
interface Net {
  down: boolean;
  ready: boolean;
  asked: Op[];
  /** Every request a prompt or the receiver made, also one that found no connection. */
  tried: Op[];
  before: (op: Op) => Effect.Effect<unknown, unknown>;
  after: (op: Op) => Effect.Effect<unknown, unknown>;
  loses: (op: Op) => boolean;
  /** Another answer than the project's own. */
  says: (op: Op) => Outcome | undefined;
  /** What another project makes of the answer. */
  alters: (answer: Outcome) => Outcome;
}
const folder = "kit";

/**
 * A project and a laptop that joined it. The laptop keeps its history in a file, so it can be closed and opened again, and the test
 * holds the connection: it can be down, wait before a request leaves, or lose an answer.
 */
export const waitingLab = Effect.fnUntraced(function* (
  draw: Parameters<typeof setup>[0],
  {
    init,
    flow = shared,
    ledger = (own) => own,
    ...options
  }: {
    init?: Effect.Effect<void>;
    flow?: typeof shared;
    /** What the project's own host writes through, so a test can hold one of its saves. */
    ledger?: (ledger: Ledger["Service"]) => Ledger["Service"];
  } & Parameters<typeof setup>[4] = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const home = yield* Effect.flatMap(fs.makeTempDirectoryScoped(), (path) =>
    Effect.promise(() => realpath(path)),
  );
  const f = yield* setup(draw, init, flow, folder, options);
  const scope = yield* Effect.scope;
  const net: Net = {
    down: false,
    ready: true,
    asked: [],
    tried: [],
    before: () => Effect.void,
    after: () => Effect.void,
    loses: () => false,
    says: () => undefined,
    alters: (answer) => answer,
  };
  const temporary = Effect.suspend(() => Effect.fail(failed("temporary")()));
  // A room of its own, so a test can take the person's use of it away.
  const room = "job" + draw.id;
  const grant = (room: string) =>
    Effect.forEach(["reader", "user"], (relation) => f.grant(room, relation), { discard: true });
  const admit = (room: string) => Effect.andThen(f.setup(room), grant(room));
  yield* grant(folder);
  yield* f.add("public", room, room, "own");
  yield* admit(room);
  const path = "/public/" + room;
  const prepared = yield* prepare(f.project, f.member, f.laptopKey, home);
  const serve = Effect.gen(function* () {
    const { rooms } = yield* f.memory(
      Effect.sync(() => net.ready),
      ledger(f.ledger),
    );
    return yield* projectHost(f.ledger, f.installed.computer, f.root, rooms.programs, {
      rooms,
      options: f.options,
    });
  });
  let current = yield* serve;
  // The connection stays when the project gets another version of a program.
  const host = new Proxy(current, { get: (_, key) => Reflect.get(current, key) });
  const binding = yield* host.register(prepared);
  // The runner takes the lock on this file, so the key signs in first.
  const live = yield* Effect.scoped(
    Effect.gen(function* () {
      const signer = yield* (yield* openPersonal(home)).signer(prepared);
      return yield* Effect.flatMap(wire(host), (socket) => connect(socket, prepared, signer)).pipe(
        Effect.provideService(Scope.Scope, scope),
      );
    }),
  );
  const exchange: Link["exchange"] = (op) =>
    Effect.suspend(() => {
      net.tried.push(op);
      return net.down ? temporary : Effect.orDie(net.before(op));
    }).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          if (net.down) return temporary;
          net.asked.push(op);
          const other = net.says(op);
          return other ? Effect.succeed(other) : Effect.map(live.exchange(op), net.alters);
        }),
      ),
      Effect.tap(() => Effect.orDie(net.after(op))),
      Effect.flatMap((answer) => (net.loses(op) ? temporary : Effect.succeed(answer))),
    );
  const helper = Sender.cases.agent.make({
    id: AgentId.make("helper"),
    name: AgentName.make("helper"),
    actsFor: f.member,
  });
  const open = Effect.fnUntraced(function* (agent = false) {
    const inside = yield* Scope.fork(scope);
    const senders = agent ? ([helper, binding.sender] as const) : ([binding.sender] as const);
    let ledger: Ledger["Service"];
    const runner = yield* openWith(
      {
        computer: Computer.cases.personal.make({ project: f.project, place, owner: f.member }),
        file: join(home, "history.db"),
        programs: [],
        senders,
      },
      (opened) => {
        ledger = opened.ledger;
        return Effect.succeed(Context.empty());
      },
    ).pipe(Scope.provide(inside));
    const { door } = yield* runner.attach(binding, []);
    const calls = routing({
      ledger: ledger!,
      computer: { project: f.project, place },
      root: binding.issuer,
      binding,
      programs: [],
      senders,
    });
    const run = <A, E>(effect: Effect.Effect<A, E, SendDoor | Scope.Scope>) =>
      effect.pipe(Effect.provideService(SendDoor, door), Scope.provide(inside));
    const link = { ...live, exchange };
    const shell = runner.fabsh({ remote: calls.remote(link) });
    return {
      ledger: ledger!,
      calls,
      link,
      run,
      shell,
      remote: calls.remote(link),
      prompt: (at = path) =>
        Effect.map(run(shell.prompt(at)), (prompt) => ({
          ...prompt,
          line: (...args: Parameters<typeof prompt.line>) => run(prompt.line(...args)),
          display: run(prompt.display),
        })),
      exec: (line: string, at = path) => run(shell.exec(at, line)),
      sync: calls.sync(link),
      ask: exchange,
      /** A prompt that has no connection at all, only what this computer saved. */
      alone: (line: string) => run(runner.fabsh({ requests: calls.requests }).exec(path, line)),
      /** What request history shows of the launches that never left. */
      history: Effect.fnUntraced(function* (at = path, job?: string) {
        const { pin } = yield* run(Effect.flatMap(shell.prompt(at), ({ display }) => display));
        const { unsent } = yield* calls
          .remote(link)
          .inspect({ read: pin, ...(job ? { job } : {}) });
        return unsent!.map(({ detail }) => detail);
      }),
      close: Scope.close(inside, Exit.void),
    };
  });
  const project = {
    sends: read(f.ledger, "os/sends"),
    prepared: read(f.ledger, "os/prepared"),
    jobs: Effect.map(facts(f.ledger), (rows) =>
      rows.filter(({ stream }) => !stream.startsWith("processes/rooms/")),
    ),
  };
  return {
    f,
    net,
    room,
    admit,
    path,
    binding,
    project,
    open,
    launch: `ci --ticket ${draw.id} as t7`,
    use: `from /public/${folder} use ci`,
    /** The project now has another version of the program under the same name. */
    upgrade: Effect.gen(function* () {
      const next = version(draw.word + 2);
      yield* f.change({ _tag: "renamed", parent: "public", room: folder, name: "old" });
      yield* f.add("public", "kit2", folder, "own");
      yield* admit("kit2");
      const entry = { kind: "program", id: next, name: "ci" };
      yield* f.change({ _tag: "added", parent: "kit2", entry });
      f.installed.versions.set(f.program, next);
      const { direct } = f.options as { direct: Map<string, object> };
      direct.set(f.registration, { ...f.selected, room: "kit2", version: next });
      current = yield* serve;
    }),
  };
});
type WaitingLab = Effect.Success<ReturnType<typeof waitingLab>>;
export type Session = Effect.Success<ReturnType<WaitingLab["open"]>>;
export const rowsOf = (session: Session) => read(session.ledger, "os/waiting");
/** What a person reads about a launch that waits, or that ended before it left. */
export const words = {
  connection: (label: string) => `waiting for connection · stop --request ${label}`,
  room: (label: string) => `waiting for room · stop --request ${label}`,
  canceled: (label: string) => `${label} canceled · nothing sent`,
  left: (label: string) => `${label} already left · no process stopped`,
  ended: (label: string) => `${label} already ended · nothing sent`,
  none: (label: string) => `No waiting request ${label}.`,
  version: (label: string) => `${label} not sent · ci changed. Run it again.`,
  access: (label: string) => `${label} not sent · the room or your access changed. Run it again.`,
  denied: (label: string) => `${label} not sent · you cannot use this room.`,
  line: (label: string, name: string) =>
    `${label} not sent · Add a summon line for @${name} in /etc/start.fab or supply it with a binding.`,
  taken: (label: string, name: string) => `${label} not sent · A different process holds @${name}.`,
  invalid: (label: string) => `${label} not sent · the project could not accept this line.`,
  unknown: (label: string) =>
    `${label} not sent · the version of ci was not known when you ran it. Run it again.`,
  history: (label: string) => `Local pending · not sent yet · stop --request ${label}`,
};
