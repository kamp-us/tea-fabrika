import dns from "node:dns";
import { realpath } from "node:fs/promises";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { AgentId, AgentName, Change } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Cause, Context, Effect, Exit, FileSystem, Result, Schedule, Schema, Stream } from "effect";
import { vi } from "vitest";

import { acquire } from "./Computer.ts";
import { SendDoor, Tree } from "./index.ts";
import { bot, implementation } from "./Names.test-support.ts";
import { delivery, fileOf, seed } from "./node.test-support.ts";
import { Computer, openWith, prepare, type ProjectHost } from "./node.ts";
import { place } from "./Routing.test-support.ts";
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
// Plants: register in RoomFlow.ts alone; put the mark outside `callWith`; use two writes.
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

const By = Schema.Struct({
  by: Schema.Struct({
    name: Schema.String,
    to: Schema.Struct({ name: Schema.String, id: Schema.String }),
  }),
});
// Fixed: one path through a real file and a real socket. Plant: save no registration.
law(
  "C1 story: each person's @scout is their own agent, from a joined laptop, as an argument, after a reopen and after it is summoned again",
  Effect.gen(function* () {
    const original = dns.lookup;
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        vi.spyOn(dns, "lookup").mockImplementation((host, ...args) => {
          if (host !== "mini.local" && host !== "127.0.0.1") throw new Error("unexpected network");
          Reflect.apply(original, dns, ["127.0.0.1", ...args]);
        }),
      ),
      (spy) => Effect.sync(() => spy.mockRestore()),
    );
    const fs = yield* FileSystem.FileSystem;
    const scratch = Effect.flatMap(fs.makeTempDirectoryScoped(), (path) =>
      Effect.promise(() => realpath(path)),
    );
    const f = yield* fixture(draw);
    yield* f.add("public", f.room, f.name);
    const ada = { human: f.owner, key: f.device };
    const noor = { human: f.member, key: f.other };
    type Person = typeof ada;
    const agentOf = Effect.fnUntraced(function* (person: Person, id: string) {
      const item = { id: AgentId.make(id), name: AgentName.make("scout") };
      yield* f.submit(Change.Joined.make({ project: f.project, agent: item }), person.key);
    });
    yield* agentOf(ada, "ada-1");
    yield* agentOf(noor, "noor-1");
    yield* f.change({
      _tag: "added",
      parent: "bin",
      entry: { kind: "program", id: version, name: "bot" },
    });
    const file = yield* fileOf;
    const authorityHome = yield* scratch;
    const program = Result.getOrThrow(
      Program.bind({ declaration: bot, implementation }, { name: "/bin/bot" }),
    );
    let host: ProjectHost;
    const project = openWith(
      {
        file,
        authorityHome,
        computer: { _tag: "project", project: f.project, place: f.computer },
        programs: [program],
        versions: new Map<Program.Any, string>([[program, version]]),
        senders: [f.host],
        shell: { direct: new Map([["/bin/bot", { room: "bin", version, declaration: bot }]]) },
      },
      (given) => {
        host = given;
        return Effect.succeed(Context.empty());
      },
    );
    yield* Effect.scoped(project);
    yield* seed(file, f.ledger);
    const open = Effect.gen(function* () {
      const { gateway } = yield* project;
      const { ledger } = host;
      const { home, services }: Agents = yield* host.agents!;
      const setup = yield* gateway!.setup({
        name: "names",
        hostname: "mini.local",
        bind: "127.0.0.1",
        port: 0,
      });
      const jobs = Effect.gen(function* () {
        const names = yield* Stream.runCollect(ledger.streams("processes/"));
        const rows = yield* Effect.forEach(names, (name) => read(ledger, name));
        return rows
          .flat()
          .sort((a, b) => a.position - b.position)
          .map((row) => row.body)
          .filter(Schema.is(ProcessLedger.Starting))
          .flatMap(({ args }) => (Schema.is(By)(args) ? [args.by.to.id] : []));
      });
      return {
        summon: Effect.fnUntraced(function* (person: Person, agent: string) {
          const answer = yield* Context.get(services, Process)
            .startChild(
              {
                name: Process.Name.make(person.human + "/scout"),
                program,
                version,
                room: yield* home.room(AgentId.make(agent)),
                args: { agent },
              } as unknown as Startable[0],
              { root: home.root, caller: home.caller, id: id() } as Startable[1],
            )
            .pipe(Effect.provideContext(services));
          if (answer._tag !== "started") return yield* Effect.die(new Error(answer._tag));
          return answer.id;
        }),
        stop: (person: Person) =>
          Context.get(services, Process)
            .terminateChild(Process.Name.make(person.human + "/scout"), {
              root: home.root,
              caller: home.caller,
              id: id(),
            })
            .pipe(Effect.provideContext(services)),
        /** The process that each started job got as an argument, oldest first. */
        jobs: (count: number) =>
          Effect.repeat(jobs, {
            until: (all) => all.length >= count,
            schedule: Schedule.spaced("20 millis"),
          }),
        /** The prompt of a laptop of this person that joined the project over the socket. */
        laptop: Effect.fnUntraced(function* (person: Person) {
          const own = yield* scratch;
          const binding = yield* gateway!.register(
            yield* prepare(f.project, person.human, person.key, own),
          );
          const personal = yield* openWith(
            {
              computer: Computer.cases.personal.make({
                project: f.project,
                place,
                owner: person.human,
              }),
              file: join(own, "history.db"),
              programs: [],
              senders: [binding.sender],
            },
            () => Effect.succeed(Context.empty()),
          );
          const calls = yield* personal.attach(binding, []);
          const { remote } = yield* calls.connect(JSON.stringify(setup));
          const typed = Effect.provideService(SendDoor, calls.door);
          const prompt = yield* personal.fabsh({ remote }).prompt(f.path).pipe(typed);
          expect(yield* prompt.line("from /bin use bot").pipe(typed)).toEqual({ _tag: "local" });
          return (line: string) => prompt.line(line).pipe(typed);
        }),
      };
    });
    const typed = "bot --by @scout";
    const saved = yield* Effect.scoped(
      Effect.gen(function* () {
        const at = yield* open;
        const hers = yield* at.summon(ada, "ada-1");
        const his = yield* at.summon(noor, "noor-1");
        const adas = yield* at.laptop(ada);
        const noors = yield* at.laptop(noor);
        expect(yield* adas("bot --by @nobody")).toMatchObject({
          _tag: "refused",
          fault: { explanation: "No @nobody here. Check the name and try again." },
        });
        expect(yield* adas(typed)).toMatchObject({ _tag: "accepted" });
        yield* at.jobs(1);
        expect(yield* noors(typed)).toMatchObject({ _tag: "accepted" });
        expect(yield* at.jobs(2)).toEqual([hers, his]);
        return { hers, his };
      }),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const at = yield* open;
        const adas = yield* at.laptop(ada);
        expect(yield* adas(typed)).toMatchObject({ _tag: "accepted" });
        yield* at.jobs(3);
        yield* at.stop(ada);
        const next = yield* at.summon(ada, "ada-1");
        expect(next).not.toBe(saved.hers);
        expect(yield* adas(typed)).toMatchObject({ _tag: "accepted" });
        expect(yield* at.jobs(4)).toEqual([saved.hers, saved.his, saved.hers, next]);
      }),
    );
  }).pipe(Effect.scoped, files, Effect.orDie),
);
