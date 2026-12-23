import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as Agent from "@kalfa/agents/program";
import {
  AgentId,
  AgentName,
  Change,
  HumanId,
  Membership,
  Sender,
  Signed,
  type Signer,
} from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, Ledger, LedgerMiddleware, RemoteLedger } from "@kalfa/ledger";
import { SendDoor, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Context,
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Option,
  Result,
  Schedule,
  Schema,
} from "effect";
import { Digest } from "effect/crypto";

import { computer, key, mounted, place, project, read } from "./CI.test-support.ts";

const program = Agent.supervise(Schedule.spaced("1 second"));
const version = "a".repeat(64);
const none = { typed: null, resolved: null };
const ada = HumanId.make("ada");
const call = Program.DeliveryId.make;
const deskVersion = "b".repeat(64);
const declaration = Program.make("desk", {
  args: {},
  inputs: { summon: Schema.Struct({ name: AgentName }).annotate({ actions: [] }) },
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [],
});
type Person = Signer<never, never>;
type Top = NonNullable<Parameters<typeof Node.openWith>[0]["shell"]>["top"];

it.live(
  "a summoned agent has its own room on an opened project, a mention gets in as far as its person lets it, a prompt starts one turn, and it all holds after a reopen",
  () =>
    Effect.gen(function* () {
      const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const file = join(home, "project.db");
      const { caller, device } = yield* mounted(file, yield* assemble("fabrika", []), true);
      if (!device) return yield* Effect.die("no device");
      const door = SendDoor.bound(project, place, [caller]);
      const asked: Agent.TurnOperation[] = [];
      const lent = new Set<string>();
      const turns = Agent.Turns.of({
        contract: Agent.operation,
        call: (operation) =>
          Effect.contextWith((context: Context.Context<never>) =>
            Effect.sync(() => {
              asked.push(operation);
              for (const { key } of [Ledger, Membership])
                if (context.mapUnsafe.has(key)) lent.add(key);
              return true;
            }),
          ),
        retire: () => Effect.void,
      });
      // Whoever summons has services of its own. The agent gets the project's, in its first life and after a reopen.
      const other = Agent.Turns.of({
        contract: Agent.operation,
        call: () => Effect.die("the turns of whoever summoned"),
        retire: () => Effect.void,
      });
      // A program of the project that summons inside its own step.
      let inStep: (name: typeof AgentName.Type) => Effect.Effect<void> = () => Effect.void;
      const implementation = Program.implement(declaration, {
        init: () => Effect.void,
        inputs: { summon: ({ name }) => inStep(name) },
      });
      const desk = Result.getOrThrow(Program.bind({ declaration, implementation }));
      const open = Effect.gen(function* () {
        let given: Node.ProjectHost | undefined;
        const named = new Map<string, NonNullable<ReturnType<NonNullable<Top>>>>();
        const runner = yield* Node.openWith(
          {
            file,
            computer,
            programs: [program, desk],
            versions: new Map<Program.Any, string>([
              [program, version],
              [desk, deskVersion],
            ]),
            senders: [caller],
            shell: { top: (name) => named.get(name) },
          },
          (host) => {
            given = host;
            return Effect.succeed(Context.make(Agent.Turns, turns));
          },
        );
        const { ledger, agents } = given!;
        const { home, services: own } = yield* agents!;
        const members = yield* Membership.make.pipe(
          Effect.provide(Identity.layer),
          Effect.provideService(RemoteLedger, ledger),
        );
        const services = own.pipe(
          Context.add(Ledger, ledger),
          Context.add(Membership, members),
          Context.add(Agent.Turns, other),
        );
        const summoner = (signer: Person) =>
          Agent.make({ signer, error: Schema.Never, program, version, home });
        const summon = (signer: Person, name: string, id: string) =>
          summoner(signer)
            .summon(
              { name: AgentName.make(name), project, harness: "first", model: none, effort: none },
              AgentId.make(id),
            )
            .pipe(Effect.provideContext(services));
        const roomOf = (id: string) => home.room(AgentId.make(id));
        const mention = Effect.fnUntraced(
          function* (name: string, to: Effect.Success<ReturnType<typeof summon>>, agent: string) {
            const room = yield* roomOf(agent);
            named.set(name, {
              to: { name: to.name, id: to.id, computer: place, room },
              registration: "agent",
              version,
              declaration: Program.binding(program).declaration!,
            });
            const posts = runner.posts!;
            const read = yield* posts.open("/public");
            const local = call(crypto.randomUUID());
            yield* posts.submit(read, local, "@" + name + " look");
            const answer = yield* Effect.repeat(
              Effect.map(posts.read("public"), (rows) => {
                const row = rows.find((one) => one.send.local === local);
                const [report] = row?._tag === "posted" ? (row.mentions ?? []) : [];
                return report && "result" in report ? report.result : report?.state;
              }),
              {
                until: (found) =>
                  found !== undefined &&
                  found !== "waiting" &&
                  !(typeof found === "object" && found._tag === "waiting"),
                schedule: Schedule.spaced("20 millis"),
              },
            );
            return answer;
          },
          Effect.provideService(SendDoor, door),
        );
        return { runner, ledger, members, summon, summoner, services, roomOf, mention };
      });
      const treeRows = (ledger: Ledger["Service"]) =>
        Effect.all([read(ledger, Tree.stream), read(ledger, Permissions.STREAM)]);

      const adas = yield* key("ada");
      const command = yield* key("ada-command");
      const saved = yield* Effect.scoped(
        Effect.gen(function* () {
          const at = yield* open;
          const link = yield* key("link");
          const sheet = yield* key("ada-sheet");
          const submit = (change: Change.Change, signer: Person) =>
            Effect.flatMap(Signed.make(change, signer), at.members.submit);
          yield* submit(
            Change.Invited.make({
              project,
              human: ada,
              invite: link.key,
              brings: { _tag: "newHuman" },
            }),
            device,
          );
          yield* at.members.submit(
            yield* Signed.accept({ project, kind: "human", sheet: sheet.key }, adas, link),
          );
          yield* submit(
            Change.Granted.make({ project, key: adas.key, kind: "human", invite: link.key }),
            device,
          );
          yield* submit(Change.Granted.make({ project, key: command.key, kind: "command" }), adas);

          const kite = yield* at.summon(device, "kite", "kite-1");
          const scout = yield* at.summon(adas, "scout", "scout-1");
          expect([kite._tag, scout._tag]).toEqual(["started", "started"]);
          const room = yield* at.roomOf("scout-1");
          const [start] = yield* read(at.ledger, ProcessLedger.streamOf(scout.name));
          expect(start!.body).toMatchObject({ room, version, parent: { process: "root" } });

          // The agent takes no mention yet, so `invalid` is the answer of one that got past the room.
          const past = { _tag: "refused", reason: "invalid" };
          expect(yield* at.mention("kite", kite, "kite-1")).toEqual(past);
          // The name is looked up as the writer, who may neither read nor use that room.
          const missing = { _tag: "refused", reason: "NoProcess" };
          expect(yield* at.mention("scout", scout, "scout-1")).toEqual(missing);
          const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
            Effect.provide(Identity.stamp),
            Effect.provideService(
              Identity.Senders,
              Effect.succeed([Sender.cases.command.make({ key: command.key, actsFor: ada })]),
            ),
          );
          for (const relation of ["reader", "user"])
            yield* at.ledger.append(
              Permissions.STREAM,
              EntryId.make("ada-lets-" + relation),
              stamp({
                type: "Write",
                body: { object: "room:" + room, relation, subject: "human:" + caller.actsFor },
                metadata: { tree: { project, sentAt: 1 } },
              }),
            );
          expect(yield* at.mention("scout", scout, "scout-1")).toEqual(past);

          expect(asked).toEqual([]);
          const to = {
            name: kite.name,
            id: kite.id,
            computer: place,
            room: yield* at.roomOf("kite-1"),
          };
          const prompt = at.runner
            .submit(to, call("ask"), {
              _tag: "prompt",
              data: { reference: "0d0b7a7e-55a4-4d55-9f55-0b1f8d2c7e02" },
            })
            .pipe(Effect.provideService(SendDoor, door));
          expect(yield* prompt).toMatchObject({ _tag: "accepted" });
          expect(yield* prompt).toMatchObject({ _tag: "accepted" });
          yield* Effect.repeat(
            Effect.sync(() => asked.length),
            { until: (n) => n > 0, schedule: Schedule.spaced("20 millis") },
          );

          // In a step the project asks whether whoever the step works for may still use the room of its program.
          const told: unknown[] = [];
          const reached = yield* Deferred.make<void>();
          const go = yield* Deferred.make<void>();
          inStep = Effect.fnUntraced(
            function* (name) {
              const ask = { name, project, harness: "first", model: none, effort: none } as const;
              // A tool of the step is refused before it runs, so the late one is a plain summon.
              const late = name === "owl";
              if (late) {
                yield* Deferred.succeed(reached, undefined);
                yield* Deferred.await(go);
              }
              const summoner = at.summoner(device);
              told.push(
                yield* Effect.result(
                  late ? summoner.summon(ask, AgentId.make("owl-1")) : summoner.summonInStep(ask),
                ),
              );
            },
            Effect.provideContext(at.services),
            Effect.orDie,
          );
          const name = Process.Name.make("desk");
          const placed = yield* at.runner
            .start({ name, room, id: call("desk") }, { name, program: desk, version: deskVersion })
            .pipe(
              Effect.provide(Tree.layer({ project, computer: place, senders: [caller] })),
              Effect.provideService(Ledger, at.ledger),
            );
          if (placed._tag !== "started") return yield* Effect.die(placed);
          const tell = (agent: string) =>
            at.runner
              .submit({ name, id: placed.id!, computer: place, room }, call(agent), {
                _tag: "summon",
                data: { name: agent },
              })
              .pipe(Effect.provideService(SendDoor, door));
          const answers = (count: number) =>
            Effect.repeat(
              Effect.sync(() => told.length),
              { until: (n) => n === count, schedule: Schedule.spaced("20 millis") },
            );
          const startsOf = (agent: string) =>
            Effect.map(
              read(
                at.ledger,
                ProcessLedger.streamOf(Process.Name.make(caller.actsFor + "/" + agent)),
              ),
              (rows) => rows.filter((row) => row.type === "starting"),
            );
          yield* tell("hawk");
          yield* answers(1);
          expect(told[0]).toMatchObject({ _tag: "Success", success: { _tag: "started" } });
          const [hawk] = yield* startsOf("hawk");
          expect(hawk!.metadata.initiator).toMatchObject({ identity: { senders: [caller] } });
          yield* tell("owl");
          yield* Deferred.await(reached);
          yield* at.ledger.append(
            Permissions.STREAM,
            EntryId.make("ada-shuts"),
            stamp({
              type: "Delete",
              body: {
                object: "room:" + room,
                relation: "user",
                subject: "human:" + caller.actsFor,
              },
              metadata: { tree: { project, sentAt: 1 } },
            }),
          );
          yield* Deferred.succeed(go, undefined);
          yield* answers(2);
          expect(told[1]).toMatchObject({ _tag: "Failure", failure: { reason: "not_started" } });
          expect(yield* startsOf("owl")).toEqual([]);
          return { kite, scout, room, rows: yield* treeRows(at.ledger) };
        }),
      );
      for (const _ of [1, 2])
        yield* Effect.scoped(
          Effect.gen(function* () {
            const at = yield* open;
            for (const agent of [saved.kite, saved.scout]) {
              expect(Option.getOrUndefined(yield* at.runner.whereis(agent.name))?.id).toBe(
                agent.id,
              );
              const rows = yield* read(at.ledger, ProcessLedger.streamOf(agent.name));
              expect(rows.filter((row) => row.type === "starting")).toHaveLength(1);
            }
            expect(yield* at.summon(adas, "scout", "scout-1")).toMatchObject({
              _tag: "already_started",
              id: saved.scout.id,
            });
            expect(asked.length).toBeGreaterThan(0);
            expect([...lent]).toEqual([]);
            expect(yield* at.roomOf("scout-1")).toBe(saved.room);
            expect(yield* treeRows(at.ledger)).toEqual(saved.rows);
          }),
        );
      // The saved hand-off is offered again at each open. The host of the turns knows it by its turn.
      expect(new Set(asked.map((one) => (one._tag === "prompt" ? one.turn : one._tag))).size).toBe(
        1,
      );
      // Stopped and summoned again, by the project as it is after a reopen: another agent, the same room.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const at = yield* open;
          yield* at
            .summoner(adas)
            .stop(AgentId.make("scout-1"))
            .pipe(Effect.provideContext(at.services));
          expect(yield* at.runner.whereis(saved.scout.name)).toEqual(Option.none());
          const next = yield* at.summon(adas, "scout", "scout-2");
          expect(next.id).not.toBe(saved.scout.id);
          expect(yield* at.roomOf("scout-2")).toBe(saved.room);
          expect(yield* Effect.flip(at.roomOf("scout-1"))).toMatchObject({ reason: "denied" });
          expect(yield* treeRows(at.ledger)).toEqual(saved.rows);
        }),
      );
      yield* Effect.scoped(open);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);

it.live(
  "a project opens without the program of its summoned agent, and the agent goes on under the same id once the program is back, with a version or without one",
  () =>
    Effect.gen(function* () {
      const fabrika = yield* assemble("fabrika", []);
      const turns = Agent.Turns.of({
        contract: Agent.operation,
        call: () => Effect.succeed(true),
        retire: () => Effect.void,
      });
      for (const own of [{ version }, {}]) {
        const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
        const file = join(home, "project.db");
        const { caller, device } = yield* mounted(file, fabrika, true);
        if (!device) return yield* Effect.die("no device");
        const open = Effect.fnUntraced(function* (programs: readonly (typeof program)[]) {
          let given: Node.ProjectHost | undefined;
          const versions = new Map<Program.Any, string>(
            own.version ? programs.map((one) => [one, own.version]) : [],
          );
          const runner = yield* Node.openWith(
            { file, computer, programs, versions, senders: [caller] },
            (host) => {
              given = host;
              return Effect.succeed(Context.make(Agent.Turns, turns));
            },
          );
          return { runner, ledger: given!.ledger, agents: given!.agents! };
        });
        const kite = yield* Effect.scoped(
          Effect.gen(function* () {
            const { ledger, agents } = yield* open([program]);
            const { home, services } = yield* agents;
            const members = yield* Membership.make.pipe(
              Effect.provide(Identity.layer),
              Effect.provideService(RemoteLedger, ledger),
            );
            return yield* Agent.make({
              signer: device,
              error: Schema.Never,
              program,
              ...own,
              home,
            })
              .summon(
                {
                  name: AgentName.make("kite"),
                  project,
                  harness: "first",
                  model: none,
                  effort: none,
                },
                AgentId.make("kite-1"),
              )
              .pipe(
                Effect.provideContext(
                  services.pipe(
                    Context.add(Ledger, ledger),
                    Context.add(Membership, members),
                    Context.add(Agent.Turns, turns),
                  ),
                ),
              );
          }),
        );
        expect(kite._tag).toBe("started");
        for (const _ of [1, 2])
          yield* Effect.scoped(
            Effect.gen(function* () {
              const { runner } = yield* open([]);
              expect(runner.unreadable).toEqual([]);
            }),
          );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { runner, ledger } = yield* open([program]);
            expect(Option.getOrUndefined(yield* runner.whereis(kite.name))?.id).toBe(kite.id);
            const rows = yield* read(ledger, ProcessLedger.streamOf(kite.name));
            expect(rows.filter((row) => row.type === "starting")).toHaveLength(1);
          }),
        );
      }
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);
