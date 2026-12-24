// S1: an installed project shows its open paid turns when somebody stops a job. T0: the hosts of a project buy from one
// budget. W1: whoever waits for the project to open hears of it, or is cut off. Only `openWith` on a real file proves what
// an installer gets without asking for it.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { EntryId } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Context, Deferred, Effect, Exit, Fiber, Option, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { job as control, line } from "./Confirmation.test-support.ts";
import { type ControlAuthority, SendDoor, type TurnHosts } from "./index.ts";
import { delivery, disk, fileOf, seed, started } from "./node.test-support.ts";
import { Computer, openWith, type PayingHost } from "./node.ts";
import { OpenFailed } from "./OpenFailed.ts";
import { limits } from "./Pack.test-support.ts";
import { ids } from "./PaidTurns.test-support.ts";
import { prepare, type ProjectHosts, type ProjectPrograms } from "./Project.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";

const version = "c".repeat(64);
const room = "public";
const given: ControlAuthority = { verify: () => Result.fail("denied"), policy: () => ({}) };

/** What the app says of the tickets: every job holds the work its turn is for. */
const facts = (dollars: number): TurnHosts => ({
  current: (_tx, asked) =>
    Result.succeed({
      reservation: { holder: asked.job, version: 1 },
      about: asked.about,
      same: true,
    }),
  budget: () => Result.succeed(dollars),
});
/** A project on a real file with its members and one agent, which `open` opens for one life. */
const site = Effect.fnUntraced(function* (
  draw: Parameters<typeof fixture>[0],
  authority?: ControlAuthority,
) {
  const f = yield* fixture(draw);
  const agent = yield* f.summon;
  const file = yield* fileOf;
  const program = Program.make("worker").pipe(Program.inputs(Schema.String, () => Effect.void));
  const options = {
    file,
    computer: Computer.cases.project.make({ project: f.project, place: f.computer }),
    programs: [program],
    versions: new Map([[program, version]]),
    ...(authority ? { authority } : {}),
  } as const;
  const open = <const Senders extends Parameters<typeof openWith>[0]["senders"], R = never>(
    senders: Senders,
    install: (host: PayingHost) => Effect.Effect<Context.Context<never>, OpenFailed, R>,
  ) => openWith({ ...options, senders }, install);
  yield* Effect.scoped(open([f.host], () => Effect.succeed(Context.empty())));
  yield* seed(file, f.ledger);
  const { door, sendDoor } = yield* f.bind([f.host]);
  const live = <A, E, R>(use: Effect.Effect<A, E, R>) =>
    use.pipe(Effect.provideService(Door, door), Effect.provideService(SendDoor, sendDoor));
  /** One job with one saved request, and the turns its step asks for with it. */
  const sample = Effect.fnUntraced(function* (
    p: Effect.Success<ReturnType<typeof open>>,
    alias: string,
  ) {
    const name = Process.Name.make(alias + draw.id);
    const born = started(
      yield* p.start({ name, room, id: delivery(alias) }, { name, program, version }),
    );
    const to = { name, id: born.id, room, computer: f.computer };
    const sent = yield* p.submit(to, delivery("work-" + alias), "work");
    if (sent._tag !== "accepted") return yield* Effect.die(sent);
    type Turns = ReturnType<PayingHost["turns"]>;
    const request: Parameters<Turns["ask"]>[0] = ["worker", version, delivery(sent.entry), "work"];
    const on = Effect.provideService(ProcessLedger.Recipient, born.id);
    const ask = Effect.fnUntraced(function* (turns: Pick<Turns, "ask">) {
      const mine = ids();
      const { reference } = mine;
      const asked = { reference, agent, work: alias, reservation: 1, about: "brief" };
      yield* turns.ask(request, asked).pipe(on);
      return { mine, request };
    });
    return { to, on, ask };
  });
  return { f, agent, file, open, live, sample };
});

// Plants: leave `outside` out of what node.ts gives a project; give the installer no `own`; ask `status` for another room than the step's.
it.effect.prop(
  "S1 a stop in an installed project shows the job's open turns, though its installer never asked for that",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const authority of [undefined, given]) {
        let host: PayingHost | undefined;
        const { f, agent, sample, open, live } = yield* site(draw, authority);
        const senders = [f.host] as const;
        const keep = (opened: PayingHost) => {
          host = opened;
          return Effect.succeed(Context.empty());
        };
        const hosts = facts(20);
        yield* Effect.gen(function* () {
          const p = yield* open(senders, keep);
          const turns = host!.turns(hosts);
          // The project's own computer asks for the agent that was summoned on it, and says nothing of who it is.
          const own = turns.own!;
          /** One job, and what its step does with one saved request. */
          const begin = Effect.fnUntraced(function* (alias: string) {
            const { to, ask, on } = yield* sample(p, alias);
            const turn = Effect.gen(function* () {
              const { mine, request } = yield* ask(turns);
              expect(yield* turns.status(request, mine.reference).pipe(on)).toEqual({
                _tag: "ready",
              });
              expect(yield* own.admit(mine)).toEqual({ _tag: "yes" });
              return mine;
            });
            return { to, turn };
          });
          const job = yield* begin("job");
          const other = yield* begin("other");
          const settled = yield* job.turn;
          yield* own.record({ _tag: "ended", ...settled, reason: "end_turn" });
          yield* own.record({
            _tag: "cost",
            ...settled,
            count: 0,
            cost: { amount: 1, currency: "USD" },
          });
          const running = yield* job.turn;
          yield* other.turn;
          expect(yield* turns.facts([f.host], job.to.id)).toMatchObject({
            known: 1,
            open: [{ reference: running.reference, payer: f.member }],
          });

          const ask = control(job.to, "stop", "ask", { _tag: "ask" });
          const asked = yield* p.control(line(ask), "prompt", ask);
          if (asked._tag !== "confirmationRequired" || !asked.question)
            return yield* Effect.die(asked);
          expect(asked.question.details.filter((text) => text.startsWith("Turn "))).toEqual([
            `Turn ${running.reference} · ${f.member} · not reported · a later charge is possible`,
          ]);

          // With a row nobody can read, a stop does not say that nothing can still cost money. It says that it cannot tell.
          yield* host!.agentLedger!.append("os/turns", EntryId.make("odd"), {
            type: "told",
            body: { odd: 1 },
          });
          const alive = yield* p.whereis(job.to.name);
          expect(Option.isSome(alive)).toBe(true);
          for (const [local, choice] of [
            ["again", { _tag: "ask" }],
            ["yes", { _tag: "answer", question: asked.question.id }],
            ["fresh", { _tag: "fresh" }],
          ] as const) {
            const stop = control(job.to, "stop", local, choice);
            const failed = yield* Effect.flip(p.control(line(stop), "prompt", stop));
            expect(failed.reason).toBe("unavailable");
          }
          expect(yield* read(host!.ledger, "os/endings")).toEqual([]);
          expect(yield* p.whereis(job.to.name)).toEqual(alive);
        }).pipe(live, Effect.scoped);
        // An agent beside its person is no single command key, so nobody asks for others there.
        yield* Effect.scoped(open([agent, f.guest], keep));
        expect(host!.turns(hosts).own).toBeUndefined();
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

const dollars = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })));
// Plants: take another budget than the one the project said; let a project that says nothing have a budget and every reservation.
for (const silent of [false, true])
  it.effect.prop(
    `T0 two hosts that buy for one job share the project's one budget, and a project that says nothing of turns buys none (${silent ? "it says nothing" : "it names a budget"})`,
    { ...draws, budget: dollars, cost: dollars },
    ({ budget, cost, ...draw }) =>
      Effect.gen(function* () {
        const { f, open, live, sample } = yield* site(draw);
        type Install = ProjectHosts<string>["install"];
        const given: Parameters<Install>[1][] = [];
        const buyer: ProjectHosts<string> = {
          admissions: [],
          install: (_place, host) =>
            Effect.sync(() => {
              given.push(host);
              return Context.empty();
            }),
        };
        const programs: ProjectPrograms<string> = {
          packs: [],
          hosts: [buyer, buyer],
          ...(silent ? {} : { turns: () => Effect.succeed(facts(budget)) }),
        };
        const prepared = yield* prepare(programs, limits([]));
        yield* Effect.gen(function* () {
          const p = yield* open([f.host], (host) =>
            prepared.install("here", host).pipe(Effect.orDie),
          );
          const [one, two] = given.map(({ turns }) => turns);
          const job = yield* sample(p, "job");
          const { mine: first } = yield* job.ask(one!);
          const tags = Effect.map(read(given[0]!.ledger, "os/turns"), (rows) =>
            rows.map(({ type }) => type),
          );
          expect(yield* tags).toEqual(["job"]);
          if (silent) {
            for (const { own } of [one!, two!])
              expect(yield* Effect.flip(own.admit(first))).toMatchObject({ reason: "unavailable" });
            expect(yield* tags).toEqual(["job"]);
            return;
          }
          if (budget === 0) {
            expect(yield* one!.own.admit(first)).toMatchObject({ _tag: "wait", why: "unset" });
            return;
          }
          expect(yield* one!.own.admit(first)).toEqual({ _tag: "yes" });
          yield* one!.own.record({ _tag: "ended", ...first, reason: "end_turn" });
          const paid = { amount: cost, currency: "USD" };
          yield* one!.own.record({ _tag: "cost", ...first, count: 0, cost: paid });
          const { mine: second } = yield* job.ask(two!);
          expect(yield* two!.own.admit(second)).toMatchObject(
            cost < budget
              ? { _tag: "yes" }
              : {
                  _tag: "wait",
                  why: "spent",
                  line: expect.stringMatching(`^\\$${cost} of \\$${budget} is`),
                },
          );
        }).pipe(live, Effect.scoped);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    { ...depth, timeout: 60_000 },
  );

// Plants: answer `opened` at once; leave out the end on a failure; end it only after the project's hosts have closed.
for (const how of [
  "opens",
  "has a host that refuses",
  "has a host that dies",
  "is stopped while a host installs",
  "has a process that nobody can read",
] as const)
  it.effect.prop(
    `W1 whoever waits for the project to open hears of it once it is open, and is cut off if it never is (it ${how})`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { f, file, open } = yield* site(draw);
        if (how === "has a process that nobody can read")
          yield* Effect.flatMap(disk(file), (ledger) =>
            ledger.append("processes/odd", EntryId.make("odd"), { type: "started", body: "odd" }),
          ).pipe(Effect.scoped);
        const test = yield* Effect.scope;
        const installing = yield* Deferred.make<void>();
        let early: unknown;
        let finished: unknown;
        const opening = yield* open([f.host], (host) =>
          Effect.gen(function* () {
            const waiter = yield* Effect.exit(host.opened).pipe(Effect.forkIn(test));
            // A host that closes lets its callers finish first, as a server does.
            yield* Effect.addFinalizer(() =>
              Effect.map(soon(Fiber.join(waiter)), (heard) => {
                finished = heard;
              }),
            );
            for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
            early = waiter.pollUnsafe();
            yield* Deferred.succeed(installing, undefined);
            if (how === "has a host that refuses")
              return yield* new OpenFailed({ reason: "program" });
            if (how === "has a host that dies") return yield* Effect.die("broken");
            if (how === "is stopped while a host installs") return yield* Effect.never;
            return Context.empty();
          }),
        ).pipe(Effect.scoped, Effect.forkIn(test));
        yield* Effect.raceFirst(Deferred.await(installing), Fiber.await(opening));
        if (how === "is stopped while a host installs") yield* Fiber.interrupt(opening);
        const ended = yield* Fiber.await(opening);
        expect(early).toBeUndefined();
        expect(Exit.isSuccess(ended)).toBe(how === "opens");
        if (how === "opens") expect(finished).toEqual(Option.some(Exit.void));
        else
          expect(finished).toMatchObject({
            _tag: "Some",
            value: { _tag: "Failure", cause: { reasons: [{ _tag: "Interrupt" }] } },
          });
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    { ...depth, timeout: 60_000 },
  );
/** Nothing when it takes too long, in real time. */
const soon = <A>(use: Effect.Effect<A>) =>
  TestClock.withLive(Effect.timeoutOption(use, "3 seconds"));
