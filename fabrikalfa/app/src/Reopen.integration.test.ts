import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as Agent from "@kalfa/agents/program";
import { AgentId, AgentName, Change, HumanId, Membership, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { type Ledger, RemoteLedger } from "@kalfa/ledger";
import { Door } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, FileSystem, Layer, Option, Schedule, Schema } from "effect";
import { Digest } from "effect/crypto";

import { computer, mounted, project, read } from "./CI.test-support.ts";

const program = Agent.supervise(Schedule.spaced("1 second"));
const worker = Program.make("worker").pipe(Program.inputs(Schema.Int, () => Effect.void));
const none = { typed: null, resolved: null };
const turns = Agent.Turns.of({
  contract: Agent.operation,
  call: () => Effect.die("no turn here"),
  retire: () => Effect.void,
});
const agent = AgentId.make("scout");
const job = Process.Name.make("job");

it.live.each([
  { place: "local", installed: true },
  { place: "local", installed: false },
  { place: "other", installed: true },
  { place: "other", installed: false },
])(
  "a project opens again with a summoned agent in its file, from the place $place, with its program installed: $installed",
  ({ place, installed }) =>
    Effect.gen(function* () {
      const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const file = join(home, "project.db");
      const people = yield* mounted(file, yield* assemble("fabrika", []), true);
      const { caller, device } = people;
      if (!device) return yield* Effect.die("no device");
      const open = Effect.gen(function* () {
        let host: Node.ProjectHost | undefined;
        const runner = yield* Node.openWith(
          {
            file,
            computer,
            programs: installed ? [worker, program] : [worker],
            senders: [caller],
          },
          (given) => {
            host = given;
            return Effect.succeed(Context.make(Agent.Turns, turns));
          },
        );
        return { runner, ledger: host!.ledger, agentLedger: host!.agentLedger! };
      });
      // The agent's own host: a second registry on the project's file.
      const agents = Effect.fnUntraced(function* (at: Effect.Success<typeof open>) {
        const services = yield* Layer.build(
          Layer.merge(JournalLedger.layer(), SupervisorLedger.layer).pipe(
            Layer.provide(Layer.succeed(RemoteLedger, at.agentLedger)),
          ),
        );
        const registry = yield* ProcessLedger.recoverOn(at.agentLedger, {
          programs: [program],
          place: Process.Place.make(place),
        }).pipe(Effect.provideContext(services), Effect.provideService(Agent.Turns, turns));
        return { services, registry };
      });
      const started = Schema.decodeUnknownSync(
        Schema.TaggedStruct("started", { id: Process.Id, pid: Process.Pid }),
      );
      const saved = yield* Effect.scoped(
        Effect.gen(function* () {
          const at = yield* open;
          const members = yield* Membership.make.pipe(
            Effect.provide(Identity.layer),
            Effect.provideService(RemoteLedger, at.ledger),
          );
          const { services, registry } = yield* agents(at);
          const own = started(
            yield* at.runner
              .start(
                { room: "public", name: job, id: Program.DeliveryId.make("job") },
                { name: job, program: worker },
              )
              .pipe(
                Effect.provideService(Door, {
                  check: () => Effect.succeed({ project, sender: caller }),
                }),
              ),
          );
          // An agent from before each one was the project's own: no parent and no room.
          const name = Process.Name.make("member/scout");
          const human = HumanId.make("member");
          yield* members.submit(
            yield* Signed.make(
              Change.Joined.make({ project, agent: { id: agent, name: AgentName.make("scout") } }),
              device,
            ),
          );
          const summoned = started(
            yield* registry
              .startChild(
                {
                  name,
                  program,
                  args: {
                    name: AgentName.make("scout"),
                    project,
                    harness: "first",
                    model: none,
                    effort: none,
                    human,
                    agent,
                  },
                },
                { id: "agents.summon:" + agent, retryOnPending: true },
              )
              .pipe(Effect.provideContext(services), Effect.provideService(Agent.Turns, turns)),
          );
          return { own: own.id, name, id: summoned.id };
        }),
      );
      const rows = (ledger: Ledger["Service"]) => read(ledger, ProcessLedger.streamOf(saved.name));
      let before: Effect.Success<ReturnType<typeof rows>> | undefined;
      for (const _ of [1, 2])
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { runner, ledger } = yield* open;
            expect(Option.getOrUndefined(yield* runner.whereis(job))?.id).toBe(saved.own);
            const live = yield* ProcessLedger.readRegistry.pipe(
              Effect.provideService(RemoteLedger, ledger),
            );
            expect(live).toContainEqual(
              expect.objectContaining({ process: saved.name, id: saved.id, place }),
            );
            before ??= yield* rows(ledger);
            expect(before.map((row) => row.type)).toEqual(["starting", "started"]);
            expect(yield* rows(ledger)).toEqual(before);
          }),
        );
      if (place === "local") return;
      // The agent's host takes back the same agent, and the project opens once more after it.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { registry } = yield* agents(yield* open);
          expect(Option.getOrUndefined(yield* registry.whereis(saved.name))?.id).toBe(saved.id);
          expect(yield* registry.whereis(job)).toEqual(Option.none());
        }),
      );
      yield* Effect.scoped(open);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);
