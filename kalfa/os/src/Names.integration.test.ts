import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { AgentId, AgentName, Change } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Cause, Context, Effect, Exit, Result, Schedule, Schema } from "effect";

import { acquire } from "./Computer.ts";
import { SendDoor, Tree } from "./index.ts";
import { bot, implementation } from "./Names.test-support.ts";
import { delivery, fileOf, seed } from "./node.test-support.ts";
import { openWith, type ProjectHost } from "./node.ts";
import { id, read } from "./Send.test-support.ts";
import { fixture } from "./Tree.test-support.ts";

// Fixed: one history on a real file for each case. Every wrong fact and every cut is listed instead.
const draw = { id: 5, word: 7, order: false };
const version = "a".repeat(64);
const declaration = Program.make("desk", {
  args: {},
  inputs: { summon: Schema.Struct({}).annotate({ actions: [] }) },
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [],
});
const agent = AgentId.make("scout-1");
type Agents = Effect.Success<NonNullable<ProjectHost["agents"]>>;
type Startable = Parameters<Context.Service.Shape<typeof Process>["startChild"]>;

/** A project on a file, whose owner has the agent `scout`. Nothing runs in it yet. */
const world = Effect.gen(function* () {
  const f = yield* fixture(draw);
  yield* f.add("public", f.room, f.name);
  const item = { id: agent, name: AgentName.make("scout") };
  yield* f.submit(Change.Joined.make({ project: f.project, agent: item }), f.device);
  const file = yield* fileOf;
  const program = Result.getOrThrow(Program.bind({ declaration: bot, implementation }));
  const name = Process.Name.make(f.owner + "/scout");
  // A program of the project that summons inside its own step.
  const told: Exit.Exit<unknown, unknown>[] = [];
  let summons: Effect.Effect<unknown, unknown> = Effect.void;
  const desk = Result.getOrThrow(
    Program.bind({
      declaration,
      implementation: Program.implement(declaration, {
        inputs: {
          summon: () =>
            Effect.suspend(() => summons).pipe(
              Effect.exit,
              Effect.map((exit) => void told.push(exit)),
            ),
        },
      }),
    }),
  );
  const project = (given: (host: ProjectHost) => void) =>
    openWith(
      {
        file,
        computer: { _tag: "project", project: f.project, place: f.computer },
        programs: [program, desk],
        versions: new Map<Program.Any, string>([
          [program, version],
          [desk, version],
        ]),
        senders: [f.host],
      },
      (host) => {
        given(host);
        return Effect.succeed(Context.empty());
      },
    );
  // A project makes its own file, and then gets the people.
  yield* Effect.scoped(project(() => {}));
  yield* seed(file, f.ledger);
  const open = Effect.gen(function* () {
    let host: ProjectHost;
    const runner = yield* project((given) => {
      host = given;
    });
    const { ledger } = host!;
    const { home, services }: Agents = yield* host!.agents!;
    const door = Effect.provideService(SendDoor, (yield* f.bind([f.host])).sendDoor);
    const room = yield* home.room(agent);
    const right = { name, program, version, room, args: { agent } };
    /** The summon of the product, with these facts in place of the right ones. */
    const summon = (child: object = {}, call: object = {}) =>
      Context.get(services, Process)
        .startChild(
          { ...right, ...child } as unknown as Startable[0],
          { root: home.root, caller: home.caller, id: id(), ...call } as Startable[1],
        )
        .pipe(Effect.provideContext(services));
    const own = yield* door(runner.fabsh({}).prompt(f.path));
    const saved = Effect.gen(function* () {
      const starts = yield* read(ledger, ProcessLedger.streamOf(name));
      return {
        starts: starts.filter(({ type }) => type === "starting").length,
        targets: (yield* read(ledger, "os/post-targets")).length,
      };
    });
    /** Any other start of an installed program. */
    const start = (child: { readonly name: typeof Process.Name.Type }) =>
      runner
        .start({ name: child.name, room, id: delivery("start") }, child as never)
        .pipe(
          door,
          Effect.provide(
            Tree.layer({ project: f.project, computer: f.computer, senders: [f.host] }),
          ),
          Effect.provideService(Ledger, ledger),
        );
    return {
      ledger,
      home,
      summon,
      saved,
      /** Whether the owner's `@scout` finds a process. */
      found: Effect.map(door(own.line("@scout note")), ({ _tag }) => _tag),
      start,
      /** A summon that a program of the project makes inside its own step, and what came of it. */
      desk: Effect.gen(function* () {
        const child = { name: Process.Name.make("desk"), program: desk, version };
        const answer = yield* start(child);
        if (!("id" in answer) || !answer.id) return yield* Effect.die(new Error(answer._tag));
        const to = { name: child.name, id: answer.id, computer: f.computer, room };
        const before = told.length;
        summons = summon();
        const sent = yield* door(runner.submit(to, delivery(id()), { _tag: "summon", data: {} }));
        expect(sent).toMatchObject({ _tag: "accepted" });
        return yield* Effect.repeat(
          Effect.sync(() => told[before]),
          { until: (exit) => exit !== undefined, schedule: Schedule.spaced("5 millis") },
        );
      }),
    };
  });
  /** Break the file at this insert, or mend it. */
  const sql = (statement: string) =>
    Effect.scoped(Effect.map(acquire(file), (db) => db.exec(statement)));
  return { f, open, sql, name, program };
});
type Open = Effect.Success<Effect.Success<typeof world>["open"]>;
const law = (name: string, body: Effect.Effect<void, unknown, never>) => it.live(name, () => body);
const files = Effect.provide(NodeServices.layer);

// Plants: skip each comparison, one at a time; register every start.
law(
  "C1.2 fixed list: a start with one wrong fact saves nothing, one that no summon made registers nothing, and the right one then works",
  Effect.gen(function* () {
    const w = yield* world;
    const at = yield* w.open;
    const other = Process.Name.make(w.f.owner + "/other");
    const wrong: Record<string, readonly [child: object, call?: object]> = {
      room: [{ room: w.f.room }],
      "no room": [{ room: undefined }],
      name: [{ name: other }],
      "agent id": [{ args: { agent: "scout-2" } }],
      "no agent": [{ args: {} }],
      parent: [{}, { caller: { ...at.home.caller, name: "desk" } }],
      root: [{}, { root: id() }],
      version: [{ version: "b".repeat(64) }],
      "no version": [{ version: undefined }],
    };
    const others = Effect.map(
      read(at.ledger, ProcessLedger.streamOf(other)),
      (rows) => rows.length,
    );
    for (const [fact, [child, call]] of Object.entries(wrong)) {
      const exit = yield* Effect.exit(at.summon(child, call));
      expect(Exit.isFailure(exit), fact).toBe(true);
      expect(yield* at.saved, fact).toEqual({ starts: 0, targets: 0 });
      expect(yield* others, fact).toBe(0);
    }
    expect(yield* at.summon()).toMatchObject({ _tag: "started" });
    expect(yield* at.saved).toEqual({ starts: 1, targets: 1 });
    expect(yield* at.found).toBe("accepted");
  }).pipe(Effect.scoped, files, Effect.orDie),
);

law(
  "C1.2 scenario: a start of an agent's name that no summon made is no agent that its person can find",
  Effect.gen(function* () {
    const w = yield* world;
    const at = yield* w.open;
    const { name, program } = w;
    yield* at.start({ name, program, version, args: { agent } } as never);
    expect(yield* at.saved).toEqual({ starts: 1, targets: 0 });
    expect(yield* at.found).toBe("refused");
  }).pipe(Effect.scoped, files, Effect.orDie),
);

const cuts: Record<string, (stream: string) => string> = {
  "before the start": (stream) => `NEW.stream='${stream}' AND NEW.type='starting'`,
  "before the registration": () => "NEW.stream='os/post-targets'",
  "after both": (stream) => `NEW.stream='${stream}' AND NEW.type='started'`,
};
const makers: Record<string, (at: Open) => Effect.Effect<unknown, unknown>> = {
  "the project": (at) => at.summon(),
  "a step": (at) => at.desk,
};
// Plants: register in RoomFlow.ts alone; leave the claim out where node.ts starts an agent; use two writes.
for (const [maker, summon] of Object.entries(makers))
  law(
    `C1.3 fixed list: a summon by ${maker} that is cut leaves one start and one registration, or neither`,
    Effect.gen(function* () {
      const w = yield* world;
      const stream = ProcessLedger.streamOf(w.name);
      for (const [cut, where] of Object.entries(cuts)) {
        yield* w.sql(
          `CREATE TRIGGER cut BEFORE INSERT ON ledger_entries WHEN ${where(stream)} BEGIN SELECT RAISE(ABORT,'cut'); END`,
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const at = yield* w.open;
            yield* Effect.exit(summon(at));
          }),
        );
        yield* w.sql("DROP TRIGGER cut");
        const both = cut === "after both";
        yield* Effect.scoped(
          Effect.gen(function* () {
            const at = yield* w.open;
            expect(yield* at.saved, cut).toEqual(
              both ? { starts: 1, targets: 1 } : { starts: 0, targets: 0 },
            );
            expect(yield* at.found, cut).toBe(both ? "accepted" : "refused");
          }),
        );
      }
    }).pipe(Effect.scoped, files, Effect.orDie),
  );
law(
  "C1.3 scenario: an agent that a step summoned is found, also after a reopen",
  Effect.gen(function* () {
    const w = yield* world;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const at = yield* w.open;
        const exit = yield* at.desk;
        expect(exit && Exit.isFailure(exit) ? Cause.pretty(exit.cause) : exit?._tag).toBe(
          "Success",
        );
        expect(yield* at.saved).toEqual({ starts: 1, targets: 1 });
        expect(yield* at.found).toBe("accepted");
      }),
    );
    const at = yield* w.open;
    expect(yield* at.saved).toEqual({ starts: 1, targets: 1 });
    expect(yield* at.found).toBe("accepted");
  }).pipe(Effect.scoped, files, Effect.orDie),
);
