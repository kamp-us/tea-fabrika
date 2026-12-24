import { realpath } from "node:fs/promises";
import { join } from "node:path";

import { AgentId, AgentName, Sender } from "@kalfa/identity";
import type { Ledger } from "@kalfa/ledger";
import { Context, Effect, FileSystem, Scope } from "effect";

import { connect } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { Computer, openWith, prepare } from "./node.ts";
import { openPersonal } from "./Personal.ts";
import { setupOwner } from "./RoomFlow.test-support.ts";
import { place, wire } from "./Routing.test-support.ts";

/**
 * A project host and a laptop that joined it. The laptop is the installed personal runner with its own history file, and its
 * prompt has the door and the connection that `Mini.ts` gives it. Only the wire is in memory.
 */
export const joined = Effect.fnUntraced(function* (
  draw: Parameters<typeof setupOwner>[0],
  /** Opens the laptop for this agent of its person, in front of the laptop itself. */
  helper?: string,
  /** Stands between the project's rooms and what they save, so that a test can hold one write open. */
  rooming: (ledger: Ledger["Service"]) => Ledger["Service"] = (ledger) => ledger,
) {
  const fs = yield* FileSystem.FileSystem;
  const home = yield* Effect.flatMap(fs.makeTempDirectoryScoped(), (path) =>
    Effect.promise(() => realpath(path)),
  );
  const f = yield* setupOwner(draw);
  const { rooms } = yield* f.memory(undefined, rooming(f.ledger));
  const host = yield* projectHost(f.ledger, f.installed.computer, f.root, rooms.programs, {
    rooms,
    options: f.options,
  });
  const prepared = yield* prepare(f.project, f.owner, f.device, home);
  const binding = yield* host.register(prepared);
  const scope = yield* Effect.scope;
  // The runner takes the lock on this file, so the key signs in first.
  const link = yield* Effect.scoped(
    Effect.gen(function* () {
      const signer = yield* (yield* openPersonal(home)).signer(prepared);
      return yield* Effect.flatMap(wire(host), (socket) => connect(socket, prepared, signer)).pipe(
        Effect.provideService(Scope.Scope, scope),
      );
    }),
  );
  const { sender } = binding;
  const agent = Sender.cases.agent.make({
    id: AgentId.make(helper ?? "none"),
    name: AgentName.make(helper ?? "none"),
    actsFor: sender.actsFor,
  });
  const senders = helper ? ([agent, sender] as const) : ([sender] as const);
  let ledger: Ledger["Service"];
  const runner = yield* openWith(
    {
      computer: Computer.cases.personal.make({ project: f.project, place, owner: sender.actsFor }),
      file: join(home, "history.db"),
      programs: [],
      senders,
    },
    (opened) => {
      ledger = opened.ledger;
      return Effect.succeed(Context.empty());
    },
  );
  const calls = yield* runner.attach(binding, []);
  return { f, rooms, prepared, host, binding, link, runner, calls, ledger: ledger! };
});
