import dns from "node:dns";
import { realpath } from "node:fs/promises";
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
  Stream,
} from "effect";
import { Digest } from "effect/crypto";
import { vi } from "vitest";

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
type Members = Effect.Success<typeof Membership.make>;
/** Ada joins the project, on the invitation of a person who is in it. */
const invited = Effect.fnUntraced(function* (members: Members, host: Person, adas: Person) {
  const link = yield* key("link");
  const sheet = yield* key("ada-sheet");
  const submit = (change: Change.Change) =>
    Effect.flatMap(Signed.make(change, host), members.submit);
  yield* submit(
    Change.Invited.make({ project, human: ada, invite: link.key, brings: { _tag: "newHuman" } }),
  );
  yield* members.submit(
    yield* Signed.accept({ project, kind: "human", sheet: sheet.key }, adas, link),
  );
  yield* submit(Change.Granted.make({ project, key: adas.key, kind: "human", invite: link.key }));
});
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
      /** The names of all that an agent holds as it asks for a turn, by the open it was in, and what a program with no needs holds. */
      const held: { readonly open: number; readonly id: string; readonly keys: string[] }[] = [];
      let opens = 0;
      let bare: readonly string[] = [];
      const turns = Agent.Turns.of({
        contract: Agent.operation,
        call: (operation) =>
          Effect.contextWith((context: Context.Context<never>) =>
            Effect.sync(() => {
              // This project pays for no mention. Law Q1 in `AgentsProcess.integration.test.ts` holds what one starts.
              if (operation._tag === "mention") return false;
              asked.push(operation);
              const id = Context.get(context, ProcessLedger.Recipient)!;
              held.push({ open: opens, id, keys: [...context.mapUnsafe.keys()] });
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
        inputs: {
          summon: ({ name }) =>
            Effect.contextWith((context: Context.Context<never>) => {
              // An agent asks inside a tool use, where the runtime adds the key of that use.
              bare = [...context.mapUnsafe.keys(), "@kalfa/program/UseKey"];
              return inStep(name);
            }),
        },
      });
      const desk = Result.getOrThrow(Program.bind({ declaration, implementation }));
      const open = Effect.gen(function* () {
        opens++;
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
            // The project finds a person's own agent by itself. The name of another's stands in for one that the installer gave.
            if (!to.name.startsWith(caller.actsFor + "/"))
              named.set(name, {
                to: { name: to.name, id: to.id, computer: place, room: yield* roomOf(agent) },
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
      // The agent takes a mention that got past the room.
      const past = { _tag: "received" };
      const missing = { _tag: "refused", reason: "NoProcess" };
      const saved = yield* Effect.scoped(
        Effect.gen(function* () {
          const at = yield* open;
          const submit = (change: Change.Change, signer: Person) =>
            Effect.flatMap(Signed.make(change, signer), at.members.submit);
          yield* invited(at.members, device, adas);
          yield* submit(Change.Granted.make({ project, key: command.key, kind: "command" }), adas);

          const kite = yield* at.summon(device, "kite", "kite-1");
          const scout = yield* at.summon(adas, "scout", "scout-1");
          expect([kite._tag, scout._tag]).toEqual(["started", "started"]);
          const room = yield* at.roomOf("scout-1");
          const [start] = yield* read(at.ledger, ProcessLedger.streamOf(scout.name));
          expect(start!.body).toMatchObject({ room, version, parent: { process: "root" } });

          expect(yield* at.mention("kite", kite, "kite-1")).toMatchObject(past);
          // The name is looked up as the writer, who may neither read nor use that room.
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
          expect(yield* at.mention("scout", scout, "scout-1")).toMatchObject(past);

          expect(asked).toEqual([]);
          const prompt = Effect.fnUntraced(function* (agent: typeof kite, id: string) {
            const room = yield* at.roomOf(id);
            const ask = at.runner
              .submit(
                { name: agent.name, id: agent.id, computer: place, room },
                call("ask-" + id),
                {
                  _tag: "prompt",
                  data: { reference: "0d0b7a7e-55a4-4d55-9f55-0b1f8d2c7e02" },
                },
              )
              .pipe(Effect.provideService(SendDoor, door));
            expect(yield* ask).toMatchObject({ _tag: "accepted" });
            expect(yield* ask).toMatchObject({ _tag: "accepted" });
            yield* Effect.repeat(
              Effect.sync(() => held.some((one) => one.id === agent.id)),
              { until: (found) => found, schedule: Schedule.spaced("20 millis") },
            );
          });
          yield* prompt(kite, "kite-1");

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
          const summoned = (told[0] as { readonly success: typeof kite & { agent: string } })
            .success;
          yield* prompt(summoned, summoned.agent);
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
          return { kite, scout, hawk: summoned, room, rows: yield* treeRows(at.ledger) };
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
            for (const agent of [saved.kite, saved.hawk])
              yield* Effect.repeat(
                Effect.sync(() => held.some(({ open, id }) => open === opens && id === agent.id)),
                { until: (found) => found, schedule: Schedule.spaced("20 millis") },
              );
            expect([...lent]).toEqual([]);
            expect(yield* at.roomOf("scout-1")).toBe(saved.room);
            expect(yield* at.mention("kite", saved.kite, "kite-1")).toMatchObject(past);
            expect(yield* treeRows(at.ledger)).toEqual(saved.rows);
          }),
        );
      // Summoned from a step or not, in its first life or after a reopen, an agent has the turns it declares beside the runtime's own parts.
      for (const { open, id, keys } of held)
        expect(
          keys.filter((key) => !bare.includes(key)),
          id + " in open " + open,
        ).toEqual([Agent.Turns.key]);
      // The saved hand-offs, one of each agent, are offered again at each open. The host of the turns knows each by its turn.
      expect(new Set(asked.map((one) => (one._tag === "prompt" ? one.turn : one._tag))).size).toBe(
        2,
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
          const own = at.summoner(device).stop(AgentId.make("kite-1"));
          yield* own.pipe(Effect.provideContext(at.services));
          expect(yield* at.mention("kite", saved.kite, "kite-1")).toEqual(missing);
          const again = yield* at.summon(device, "kite", "kite-2");
          expect(again.id).not.toBe(saved.kite.id);
          expect(yield* at.mention("kite", again, "kite-2")).toMatchObject(past);
          // Nothing saved before is touched. Each later agent gets its three rights in the room that was there.
          const [tree, rights] = saved.rows;
          const [treeNow, rightsNow] = yield* treeRows(at.ledger);
          expect(treeNow).toEqual(tree);
          expect(rightsNow.slice(0, rights.length)).toEqual(rights);
          const rooms = { scout: saved.room, kite: yield* at.roomOf("kite-2") };
          expect(rightsNow.slice(rights.length)).toMatchObject(
            (["scout", "kite"] as const).flatMap((name) =>
              ["agentReader", "agentWriter", "agentUser"].map((relation) => ({
                type: "Write",
                body: { object: "room:" + rooms[name], relation, subject: `agent:${name}-2` },
              })),
            ),
          );
        }),
      );
      yield* Effect.scoped(open);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);

const task = Program.make("task", {
  args: { by: Program.ActorName },
  inputs: { go: Schema.Struct({}).annotate({ actions: [] }) },
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [],
});
const By = Schema.Struct({
  by: Schema.Struct({
    name: Schema.String,
    to: Schema.Struct({ name: Schema.String, id: Schema.String }),
  }),
});

// Fixed: one path through a real file and a real socket. Plant: save no registration.
it.live(
  "C1 story: each person's @scout is their own agent, from a joined laptop, as an argument, after a reopen and after it is summoned again",
  () =>
    Effect.gen(function* () {
      const original = dns.lookup;
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          vi.spyOn(dns, "lookup").mockImplementation((host, ...args) => {
            if (host !== "mini.local" && host !== "127.0.0.1")
              throw new Error("unexpected network");
            Reflect.apply(original, dns, ["127.0.0.1", ...args]);
          }),
        ),
        (spy) => Effect.sync(() => spy.mockRestore()),
      );
      const fs = yield* FileSystem.FileSystem;
      const scratch = Effect.flatMap(fs.makeTempDirectoryScoped(), (path) =>
        Effect.promise(() => realpath(path)),
      );
      const file = join(yield* scratch, "project.db");
      const authorityHome = yield* scratch;
      const { caller, device } = yield* mounted(file, yield* assemble("fabrika", []), true);
      if (!device) return yield* Effect.die("no device");
      const adas = yield* key("ada");
      const turns = Agent.Turns.of({
        contract: Agent.operation,
        call: () => Effect.succeed(true),
        retire: () => Effect.void,
      });
      const bound = Result.getOrThrow(
        Program.bind(
          {
            declaration: task,
            implementation: Program.implement(task, { inputs: { go: () => Effect.void } }),
          },
          { name: "/bin/task" },
        ),
      );
      const open = Effect.gen(function* () {
        let given: Node.ProjectHost | undefined;
        const runner = yield* Node.openWith(
          {
            file,
            computer,
            authorityHome,
            programs: [program, bound],
            versions: new Map<Program.Any, string>([
              [program, version],
              [bound, deskVersion],
            ]),
            senders: [caller],
            shell: {
              direct: new Map([
                ["/bin/task", { room: "bin", version: deskVersion, declaration: task }],
              ]),
            },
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
          Context.add(Agent.Turns, turns),
        );
        const summoner = (signer: Person) =>
          Agent.make({ signer, error: Schema.Never, program, version, home });
        const { gateway } = runner;
        const setup = yield* gateway!.setup({
          name: "names",
          hostname: "mini.local",
          bind: "127.0.0.1",
          port: 0,
        });
        /** A laptop of this person that joined the project over the socket, and what its lines start. */
        const laptop = Effect.fnUntraced(function* (human: HumanId, signer: Person) {
          const home = yield* scratch;
          const binding = yield* gateway!.register(
            yield* Node.prepare(project, human, signer, home),
          );
          const { sender } = binding;
          const personal = yield* Node.openWith(
            {
              computer: Node.Computer.cases.personal.make({
                project,
                place: Process.Place.make("personal"),
                owner: human,
              }),
              file: join(home, "history.db"),
              programs: [],
              senders: [sender],
            },
            () => Effect.succeed(Context.empty()),
          );
          const calls = yield* personal.attach(binding, []);
          const { remote } = yield* calls.connect(JSON.stringify(setup));
          const run = Effect.provideService(SendDoor, calls.door);
          const prompt = yield* personal.fabsh({ remote }).prompt("/public").pipe(run);
          expect(yield* prompt.line("from /bin use task").pipe(run)).toEqual({ _tag: "local" });
          return (line: string) => prompt.line(line).pipe(run);
        });
        /** The agent that each task got, in the order they were started. */
        const starts = Effect.gen(function* () {
          const names = yield* Stream.runCollect(ledger.streams("processes/"));
          const rows = yield* Effect.forEach(names, (name) => read(ledger, name));
          return rows
            .flat()
            .sort((a, b) => a.position - b.position)
            .map((row) => row.body)
            .filter(Schema.is(ProcessLedger.Starting))
            .flatMap(({ args }) => (Schema.is(By)(args) ? [args.by] : []));
        });
        return {
          ledger,
          members,
          laptop,
          tasks: (count: number) =>
            Effect.repeat(starts, {
              until: (all) => all.length >= count,
              schedule: Schedule.spaced("20 millis"),
            }),
          summon: (signer: Person, id: string) =>
            summoner(signer)
              .summon(
                {
                  name: AgentName.make("scout"),
                  project,
                  harness: "first",
                  model: none,
                  effort: none,
                },
                AgentId.make(id),
              )
              .pipe(Effect.provideContext(services)),
          stop: (signer: Person, id: string) =>
            summoner(signer).stop(AgentId.make(id)).pipe(Effect.provideContext(services)),
        };
      });
      const typed = "task --by @scout";
      const missing = {
        _tag: "refused",
        fault: { explanation: "No @nobody here. Check the name and try again." },
      };
      const saved = yield* Effect.scoped(
        Effect.gen(function* () {
          const at = yield* open;
          const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
            Effect.provide(Identity.stamp),
            Effect.provideService(Identity.Senders, Effect.succeed([caller])),
          );
          yield* at.ledger.append(
            Tree.stream,
            EntryId.make("task"),
            stamp({
              type: "changed",
              body: {
                _tag: "added",
                parent: "bin",
                entry: { kind: "program", id: deskVersion, name: "task" },
              },
              metadata: { tree: { project, sentAt: 1 } },
            }),
          );
          yield* invited(at.members, device, adas);
          const hers = yield* at.summon(adas, "ada-1");
          const his = yield* at.summon(device, "noor-1");
          expect([hers._tag, his._tag]).toEqual(["started", "started"]);
          const adasLaptop = yield* at.laptop(ada, adas);
          const noors = yield* at.laptop(caller.actsFor, device);
          expect(yield* adasLaptop("task --by @nobody")).toMatchObject(missing);
          expect(yield* adasLaptop(typed)).toMatchObject({ _tag: "accepted" });
          yield* at.tasks(1);
          expect(yield* noors(typed)).toMatchObject({ _tag: "accepted" });
          expect((yield* at.tasks(2)).map(({ to }) => to.id)).toEqual([hers.id, his.id]);
          return { hers, his };
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const at = yield* open;
          const line = yield* at.laptop(ada, adas);
          expect(yield* line(typed)).toMatchObject({ _tag: "accepted" });
          expect((yield* at.tasks(3)).at(-1)!.to.id).toBe(saved.hers.id);
          yield* at.stop(adas, "ada-1");
          const next = yield* at.summon(adas, "ada-2");
          expect(next.id).not.toBe(saved.hers.id);
          expect(yield* line(typed)).toMatchObject({ _tag: "accepted" });
          expect((yield* at.tasks(4)).map(({ to }) => to.id)).toEqual([
            saved.hers.id,
            saved.his.id,
            saved.hers.id,
            next.id,
          ]);
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);
