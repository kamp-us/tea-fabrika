// A program gets what it declared, whichever way it starts. One project in memory, with its real rooms, guard and start file: programs of a
// pack, a program of the host with a declaration, and one with none.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import {
  Arbitrary,
  Context,
  Effect,
  Duration,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Result,
  Schedule,
  Schema,
  SchemaGetter,
  SchemaTransformation,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { KnownPrograms, savedAge, shortestInterval } from "./Bindings.ts";
import { connectionsOf } from "./Connections.ts";
import { answer, on, wire } from "./Defaults.test-support.ts";
import { contextOf } from "./Given.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { answers, InspectDeps, InspectHelp, inspector } from "./Inspect.ts";
import { bin } from "./InspectHost.ts";
import {
  allowed,
  delivery,
  disk,
  fileOf,
  installation,
  isolated,
  seed,
  target,
} from "./node.test-support.ts";
import { open, openWith } from "./node.ts";
import { build, native, root, script, version } from "./Pack.test-support.ts";
import { FlowSteps } from "./programs/Flow.ts";
import { depth, lab, nameOf, needs } from "./ProjectStart.test-support.ts";
import { setup } from "./RoomFlow.test-support.ts";
import { scriptStart } from "./Script.ts";
import { packOf, send } from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { ScriptHost } from "./Send.ts";
import { depth as few, draws, fixture } from "./Tree.test-support.ts";

const roles = ["a", "b", "c"] as const;
type Role = (typeof roles)[number];
type Held = Readonly<Record<Role, boolean>>;
const held = Arbitrary.schema(Schema.Record(Schema.Literals(roles), Schema.Boolean));
const contractOf = (role: Role) => ({
  role,
  operation: "ask",
  path: [],
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
});
interface Provided {
  readonly contract: ReturnType<typeof contractOf>;
  readonly call: (n: number) => Effect.Effect<number>;
}
interface Offered {
  readonly Offered: unique symbol;
}
/** A service for each role, which any program may declare. */
const offered = roles.map((role) => ({
  service: Context.Service<Offered, Provided>("test/given/" + role),
  contract: contractOf(role),
}));
const needsOf = (own: Held) => offered.filter(({ contract }) => own[contract.role]);
const keysOf = (own: Held) => needsOf(own).map(({ service }) => service.key);
/** What the installer returned: every service above, and one of its own that no declaration names. */
const Own = Context.Service<"own", string>("test/given/own");
const installer = offered.reduce(
  (context, { service, contract }) =>
    Context.add(context, service, { contract, call: (n) => Effect.succeed(n + 1) }),
  Context.make(Own, "own") as Context.Context<never>,
);
/** What a person, or whoever opens the project, has around them. */
const Around = Context.Service<"around", string>("test/given/around");
const Setting = Context.Reference<string>("test/given/setting", { defaultValue: () => "none" });
const around =
  (who: string) =>
  <A, E, R>(use: Effect.Effect<A, E, R>) =>
    use.pipe(Effect.provideService(Around, who), Effect.provideService(Setting, who));

const works = { look: 0, fall: 1, child: 2 } as const;
type At = "init" | "step" | "output";
interface Look {
  readonly who: string;
  readonly at: At;
  readonly process: typeof Process.Id.Type | undefined;
  readonly keys: readonly string[];
}
/** Programs that note what they hold each time they run. */
const watched = () => {
  const looks: Look[] = [];
  const fallen = new Set<unknown>();
  const child: { spec?: ProcessLedger.ChildSpec<Program.Any> } = {};
  /** The service of a role, as the last program that held it was given it. */
  const lent = new Map<string, Provided>();
  const answers: { readonly role: string; readonly who: string; readonly ok: boolean }[] = [];
  const look = (who: string, at: At) =>
    Effect.contextWith((context: Context.Context<never>) =>
      Effect.sync(() => {
        const process = Context.get(context, ProcessLedger.Recipient);
        looks.push({ who, at, process, keys: [...context.mapUnsafe.keys()].toSorted() });
      }),
    );
  const pair = (who: string, name: string, own: Held) => {
    const declaration = Program.make(name, {
      args: {},
      inputs: { work: Schema.Struct({ n: Schema.Int }).annotate({ actions: [] }) },
      outputs: { n: Schema.Int },
      events: {},
      startup: { actions: [] },
      needs: needsOf(own),
    });
    const implementation = Program.implement(declaration, {
      init: () => look(who, "init"),
      inputs: {
        work: ({ n }) =>
          Effect.gen(function* () {
            yield* look(who, "step");
            const id = yield* ProcessLedger.Recipient;
            if (n === works.fall && !fallen.has(id)) {
              fallen.add(id);
              return yield* Effect.die("fell");
            }
            // A declaration has no word for the runtime's own parts, which every process holds.
            if (n === works.child) yield* Process.startChild(child.spec!);
            // What one program was given, in the hands of this one.
            for (const [role, service] of lent)
              answers.push({ role, who, ok: Exit.isSuccess(yield* Effect.exit(service.call(n))) });
          }) as Effect.Effect<void>,
      },
      outputs: () => Effect.as(look(who, "output"), { n: 1 }),
    });
    return { declaration, implementation };
  };
  const lend = (role: string, service: Provided) => lent.set(role, service);
  return { looks, pair, look, child, lend, lent, answers };
};
type Watched = ReturnType<typeof watched>;
const nobody: Held = { a: false, b: false, c: false };

/** A program that asks for its first service once, and leaves it for others to try. */
const lender = (w: Watched, name: string, own: Held) => {
  const { declaration } = w.pair(name, name, own);
  const implementation = Program.implement(declaration, {
    inputs: {
      work: () =>
        Effect.gen(function* () {
          for (const { service, contract } of needsOf(own)) w.lend(contract.role, yield* service);
        }) as Effect.Effect<void>,
    },
    outputs: () => Effect.succeed({ n: 1 }),
  });
  return { declaration, implementation };
};

const until = (done: () => boolean, what: string) =>
  Effect.repeat(
    Effect.andThen(
      TestClock.adjust(1),
      Effect.promise(() => new Promise((next) => setImmediate(next))),
    ),
    { until: done, times: 2000 },
  ).pipe(Effect.tap(() => (done() ? Effect.void : Effect.die(new Error("not seen: " + what)))));

/** What the runtime gives a program that declares nothing, on `@kalfa/program` alone: the one place this file reads it from. */
const runtimeOn = Effect.fnUntraced(function* (
  around: (ledger: Ledger["Service"]) => Ledger["Service"] = (ledger) => ledger,
) {
  const w = watched();
  const program = Program.supervise(
    Result.getOrThrow(Program.bind(w.pair("bare", "bare", nobody))),
    { restart: ProcessLedger.restartAfter([0]) },
  );
  const ledger = around(yield* Ledger.pipe(Effect.provide(Memory.layer())));
  const place = Process.Place.make("bare");
  const all = Layer.merge(JournalLedger.layer(), SupervisorLedger.layer).pipe(
    Layer.provide(Layer.succeed(RemoteLedger, ledger)),
  );
  // SAFETY: this program declares nothing, so no call here can ask for an offered service.
  const parts = (yield* Layer.build(all)) as Context.Context<Layer.Success<typeof all> | Offered>;
  let given: ((program: object) => Context.Context<never>) | undefined;
  const service = yield* ProcessLedger.recoverOn(ledger, {
    place,
    programs: [program],
    versions: new Map([[program, "bare"]]),
    installation: {
      contextOf: () => Context.empty(),
      opened: (of) => {
        given = of;
      },
      waiting: new Set(),
      resolve: () => program,
      accepts: () => true,
      build: () => "bare",
    },
  }).pipe(Effect.provideContext(parts));
  const { id } = (yield* service
    .startChild({ name: nameOf("bare"), program, version: "bare" }, { id: "start" })
    .pipe(Effect.provideContext(parts))) as { readonly id: typeof Process.Id.Type };
  w.child.spec = { name: nameOf("kid"), program, version: "bare" };
  yield* service.send(nameOf("bare"), { _tag: "work", data: { n: works.child } }, { id: "work" });
  yield* until(() => w.looks.some(({ at }) => at === "output"), "the bare program");
  const own = new Map(w.looks.map((look) => [look.at, look.keys]));
  const source = { name: nameOf("bare"), id, program, version: "bare", given: given!(program) };
  yield* yield* ledger
    .transaction((tx) => ({ read: ProcessLedger.observation(tx, source) }))
    .pipe(Effect.map(({ read }) => read));
  return (at: At | "read") => (at === "read" ? w.looks.at(-1)!.keys : own.get(at)!);
});

/** Each program that looked held exactly the runtime's parts and what it declared. What it shows is run by its process and by whoever reads it. */
const exact = (
  w: Watched,
  base: Effect.Success<ReturnType<typeof runtimeOn>>,
  declared: Readonly<Record<string, readonly string[]>>,
) => {
  for (const { who, at, keys } of w.looks) {
    const all = (from: At | "read") => [...base(from), ...declared[who]!].toSorted();
    const read = at === "output" && !keys.includes("@kalfa/program/Guard");
    expect(keys, who + " " + at).toEqual(all(read ? "read" : at));
  }
};

// Plants: answer with more than was declared; take out one way of starting; let the version before a change speak for the one after.
it.effect.prop(
  "C1 property: each program holds the runtime's parts and what it declared: from the start file, a room, another program or the host, after a fall, a change of version and a reopen",
  { ...draws, first: held, other: held, kept: held, hosted: held },
  Effect.fnUntraced(function* ({ first, other, kept, hosted, ...draw }) {
    const w = watched();
    const next: Held = { a: first.a && kept.a, b: first.b && kept.b, c: first.c && kept.c };
    const bound = (who: string, name: string, own: Held) =>
      Program.supervise(Result.getOrThrow(Program.bind(w.pair(who, name, own))), {
        restart: ProcessLedger.restartAfter([0]),
      });
    const mine = bound("hosted", "hosted", hosted);
    const plain = Program.make("plain").pipe(
      Program.init(() => w.look("plain", "init")),
      Program.inputs(Schema.Unknown, () => w.look("plain", "step")),
    );
    const release = version(50);
    const f = yield* lab(draw, {
      names: ["first", "other"],
      serving: ["good"],
      limited: true,
      pack: [
        native("first", w.pair("first", "first", first), version(1)),
        native("other", w.pair("other", "other", other), version(2)),
        native("good", w.pair("good", "good", nobody), version(3)),
      ],
      later: [native("first", w.pair("next", "first", next), version(4))],
      programs: new Map<Program.Any, string>([
        [mine, release],
        [plain, release],
      ]),
      installer,
    });
    const entry = (name: string) => f.installation.entries.get("/packs/sample/" + name)!;
    w.child.spec = {
      name: nameOf("child"),
      program: entry("first").program,
      version: version(1),
      room: "public",
    };
    const declared = {
      first: keysOf(first),
      next: keysOf(next),
      other: keysOf(other),
      good: [],
      hosted: keysOf(hosted),
      plain: [...installer.mapUnsafe.keys(), Program.Follow.key],
    };
    const base = yield* runtimeOn();
    const seen = (id: string, who: string, count = 1) =>
      until(
        () =>
          w.looks.filter((l) => l.process === id && l.who === who && l.at === "step").length >=
          count,
        who + " " + id,
      );
    type P = Effect.Success<ReturnType<typeof f.open>>;
    const caller = { name: "root", pid: Process.Pid.make("root") };
    const begin = (p: P, name: string, program: Program.Any) =>
      p.registry.start({ name: nameOf(name), program, version: release, room: "public" } as never, {
        id: name,
        root: f.root,
        caller,
      });
    const bindings = needsOf(first).map(({ contract }) => contract.role + ": @good");
    const jobs = yield* Effect.scoped(
      Effect.gen(function* () {
        const p = yield* f.open([f.host]).pipe(around("opener"));
        const reports = yield* p
          .deploy({
            request: EntryId.make("one"),
            deploy: "one",
            source: [
              "from /packs/sample use first, other, good",
              "summon good as good",
              "summon other as line",
              "summon first" +
                (bindings.length ? " with { " + bindings.join(", ") + " }" : "") +
                " as moved",
            ].join("\n"),
          })
          .pipe(around("deployer"));
        expect(reports.map(({ status }) => status)).toEqual(["started", "started", "started"]);
        const [, line, moved] = reports.map(({ actual }) => actual!);
        const typed = yield* p.job("other", "typed").pipe(around("typist"));
        const work = Effect.fnUntraced(function* (
          to: Parameters<P["work"]>[0],
          n: number,
          key: string,
        ) {
          expect(yield* p.work(to, n, key).pipe(around("sender")), key).toMatchObject({
            _tag: "accepted",
          });
        });
        yield* work(typed, works.child, "child");
        yield* seen(typed.id, "other");
        yield* until(
          () => w.looks.some(({ who, process }) => who === "first" && process !== moved!.id),
          "the child",
        );
        yield* work(typed, works.fall, "fall");
        yield* seen(typed.id, "other", 3);
        yield* work(line!, works.fall, "line-falls");
        yield* seen(line!.id, "other", 2);
        const own = [];
        for (const [name, program] of [
          ["mine", mine],
          ["plain", plain],
        ] as const) {
          const answer = yield* begin(p, name, program).pipe(around("host"));
          if (answer._tag !== "started") return yield* Effect.die(answer);
          own.push({ name: nameOf(name), id: answer.id!, room: "public" });
          yield* work({ ...typed, ...own.at(-1)! }, works.look, name);
          yield* seen(answer.id!, name === "mine" ? "hosted" : "plain");
        }
        const change = yield* p
          .changeService({
            request: EntryId.make("change"),
            name: nameOf("moved"),
            id: moved!.id,
            registration: entry("first").source.registration,
            from: version(1),
            to: version(4),
          })
          .pipe(around("changer"));
        expect(change._tag).toBe("selected");
        yield* work(moved!, works.look, "moved");
        yield* seen(moved!.id, "next");
        return [
          ["other", typed],
          ["other", line!],
          ["next", moved!],
          ["hosted", { ...typed, ...own[0]! }],
          ["plain", { ...typed, ...own[1]! }],
        ] as const;
      }),
    );
    exact(w, base, declared);
    w.looks.length = 0;
    const p = yield* f.open([f.host]).pipe(around("second opener"));
    for (const [who, to] of jobs) {
      yield* p.work(to, works.look, "again-" + to.id).pipe(around("sender"));
      yield* seen(to.id, who);
    }
    exact(w, base, declared);
  }, Effect.scoped),
  depth,
);

/** Who a saved row's sender chain names. */
const chainOf = (row: { readonly body: unknown; readonly metadata: unknown }) =>
  row as {
    readonly body: {
      readonly to: { readonly id: string };
      readonly senders: readonly unknown[];
      readonly result: { readonly to?: { readonly id: string } };
    };
    readonly metadata: { readonly identity: { readonly senders: readonly unknown[] } };
  };

// Plant: take the room's own process out.
it.effect.prop(
  "C2 property: of two people in one room each has a program that holds what it declared, and its rows name the person who started it",
  { ...draws, first: held, other: held },
  Effect.fnUntraced(function* ({ first, other, ...draw }) {
    const w = watched();
    const f = yield* lab(draw, {
      names: ["first", "other"],
      pack: [
        native("first", w.pair("first", "first", first), version(1)),
        native("other", w.pair("other", "other", other), version(2)),
      ],
      installer,
    });
    const base = yield* runtimeOn();
    const p = yield* f.open([f.host]).pipe(around("opener"));
    const people = [
      ["first", f.guest],
      ["other", f.host],
    ] as const;
    for (const [i, [program, person]] of people.entries()) {
      const own = yield* p.connect([person]);
      const to = yield* p.job(program, "job" + i, [person], own).pipe(around(program));
      expect(yield* own.work(to, works.look, "look" + i).pipe(around(program))).toMatchObject({
        _tag: "accepted",
      });
      yield* until(
        () => w.looks.some(({ who, at }) => who === program && at === "output"),
        program,
      );
      const decisions = (yield* read(f.ledger, "os/steps")).map(chainOf);
      const { body, metadata } = decisions.find((row) => row.body.result.to?.id === to.id)!;
      expect([body.senders, metadata.identity.senders]).toEqual([[person], [person]]);
      const mail = (yield* read(f.ledger, "inbox/" + to.name)).map(chainOf);
      for (const row of mail) expect(row.metadata.identity.senders).toEqual([person]);
    }
    exact(w, base, { first: keysOf(first), other: keysOf(other) });
  }, Effect.scoped),
  depth,
);

/** A Ledger that notes what each process holds as it reads or writes there, by the process. */
const noted = () => {
  const held = new Map<string, Set<string>>();
  const note = <A, E, R>(use: Effect.Effect<A, E, R>) =>
    Effect.contextWith((context: Context.Context<never>) => {
      const id = Context.get(context, ProcessLedger.Recipient);
      if (id) {
        const keys = held.get(id) ?? new Set<string>();
        for (const key of context.mapUnsafe.keys()) keys.add(key);
        held.set(id, keys);
      }
      return use;
    });
  const over = (ledger: Ledger["Service"]) =>
    Ledger.of({
      ...ledger,
      append: (...given) => note(ledger.append(...given)),
      transaction: (body) => note(ledger.transaction(body)),
    });
  return { held, over };
};

/** A script of these files that somebody woke, beside one more program, in a project whose Ledger notes what each process holds. */
const awake = Effect.fnUntraced(function* (
  draw: Parameters<typeof lab>[0],
  files: Parameters<typeof build>[0],
  other: Watched["pair"] extends (...given: never) => infer P ? P : never,
  args: Readonly<Record<string, unknown>> = {},
  programs: ReadonlyMap<Program.Any, string> = new Map(),
) {
  const pack = yield* build(files);
  const view = yield* fixture(draw);
  for (const change of pack.changes) yield* view.change(change);
  const tree = yield* view.browser();
  const plan = yield* Script.prepare(pack, "/packs/sample", "task").pipe(
    Effect.provideService(Tree, tree),
  );
  const f = yield* lab(draw, {
    names: ["other"],
    pack: [native("other", other, version(2))],
    programs: new Map([...plan.versions, ...programs]),
    installer: Context.add(installer, Tree, tree),
    inspector: inspector({ read: () => Effect.die("no look") }),
  });
  for (const change of pack.changes) if (change.entry.kind === "program") yield* f.change(change);
  const book = noted();
  const p = yield* f.open([f.guest], book.over(f.ledger)).pipe(around("opener"));
  const caller = { name: "root", pid: Process.Pid.make("root") };
  const start = Effect.fnUntraced(function* (name: string, spec: object) {
    const answer = yield* p.registry
      .start({ name: nameOf(name), room: "public", ...spec } as never, {
        id: name,
        root: f.root,
        caller,
      })
      .pipe(around("host"));
    if (answer._tag !== "started") return yield* Effect.die(answer);
    return answer.id!;
  });
  const job = yield* start("job", Result.getOrThrow(plan.spec(nameOf("job"), "public", args, [])));
  const { sendDoor } = yield* f.bind([f.guest]);
  /** A message from the person whose job this is, and what became of it. */
  const submit = (
    to: { readonly name: typeof Process.Name.Type; readonly id: typeof Process.Id.Type },
    key: string,
    message: Parameters<typeof p.p.submit>[2],
  ) =>
    p.p
      .submit(
        { room: "public", computer: f.computer, ...to },
        Program.DeliveryId.make(key),
        message,
      )
      .pipe(Effect.provideService(SendDoor, sendDoor), around("sender"));
  const send = (...given: Parameters<typeof submit>) =>
    Effect.map(submit(...given), (answer) =>
      expect(answer, given[1]).toMatchObject({ _tag: "accepted" }),
    );
  yield* send({ name: nameOf("job"), id: job }, "wake", { _tag: "@wake" });
  return { f, p, book, start, job: { name: nameOf("job"), id: job }, send, submit, sendDoor };
});

/** A person's job, and a script with one step that ran. */
const scripted = Effect.fnUntraced(function* (
  draw: Parameters<typeof lab>[0],
  own: { readonly worker: Held; readonly other: Held },
  programs: ReadonlyMap<Program.Any, string>,
) {
  const w = watched();
  const s = yield* awake(
    draw,
    [
      native("worker", w.pair("worker", "worker", own.worker), version(1)),
      script("task", "from . use worker\nworker as only"),
    ],
    w.pair("other", "other", own.other),
    {},
    programs,
  );
  const typed = yield* s.p.job("other", "typed").pipe(around("typist"));
  yield* until(() => w.looks.some(({ who }) => who === "worker"), "the script's step");
  return { ...s, w, typed };
});

// Plants: give the runner the room's service; give the room's process the runner's; give `help` the service of `deps`.
it.effect.prop(
  "C3 property: a script's runner, the room's own process, help and deps each hold the runtime's parts and their own row",
  { ...draws, worker: held },
  Effect.fnUntraced(function* ({ worker, ...draw }) {
    const { w, f, book, start, job } = yield* scripted(
      draw,
      { worker, other: nobody },
      bin.versions,
    );
    const bare = noted();
    const base = yield* runtimeOn(bare.over);
    const runtime = new Set([
      // What Effect puts around a call that it may try again.
      Schedule.CurrentMetadata.key,
      ...(["init", "step", "output"] as const).flatMap(base),
      ...[...bare.held.values()].flatMap((keys) => [...keys]),
    ]);
    const [decision] = (yield* read(f.ledger, "os/steps")).map(chainOf);
    const [deps, help] = bin.programs;
    const asked = (program: Program.Any) => ({
      program,
      version: bin.versions.get(program),
      args: { process: nameOf("typed") },
    });
    const rows: Record<string, readonly [string, readonly string[]]> = {
      runner: [job.id, [ScriptHost.key, KnownPrograms.key, Tree.key, ...keysOf(worker)]],
      room: [decision!.body.to.id, [FlowSteps.key]],
      deps: [yield* start("deps", asked(deps!)), [InspectDeps.key]],
      help: [yield* start("help", asked(help!)), [InspectHelp.key]],
    };
    for (const [who, [id, own]] of Object.entries(rows))
      expect([...book.held.get(id)!].filter((key) => !runtime.has(key)).toSorted(), who).toEqual(
        own.toSorted(),
      );
    exact(w, base, { worker: keysOf(worker), other: [] });
  }, Effect.scoped),
  depth,
);

// Plants: read a step of a script without what it is given; read a followed job without it; answer with more than was declared.
it.effect.prop(
  "C6 property: what a program shows is run with the runtime's parts and what it declared, whoever reads it: a person, another program, or the script it is a step of",
  { ...draws, worker: held, other: held },
  Effect.fnUntraced(function* ({ worker, other, ...draw }) {
    let target: { name: typeof Process.Name.Type; id: typeof Process.Id.Type } | undefined;
    const reader = Program.make("reader").pipe(
      Program.inputs(Schema.String, (key) =>
        Effect.gen(function* () {
          const follow = yield* Effect.serviceOption(Program.Follow);
          yield* Option.getOrThrow(follow).call({
            _tag: "open",
            id: Program.DeliveryId.make(key),
            target: target!.id,
            name: target!.name,
          });
        }),
      ),
    );
    const release = version(60);
    const s = yield* scripted(draw, { worker, other }, new Map([[reader, release]]));
    const { w, p, job, typed, send } = s;
    const base = yield* runtimeOn();
    const own = {
      name: nameOf("reader"),
      id: yield* s.start("reader", { program: reader, version: release }),
    };
    const person = (to: typeof job, key: string) =>
      p.p
        .follow({ _tag: "open", id: Program.DeliveryId.make(key), target: to.id, name: to.name })
        .pipe(Effect.provideService(SendDoor, s.sendDoor), around("reader"));
    const readers = {
      person,
      program: (to: typeof job, key: string) =>
        Effect.suspend(() => {
          target = to;
          return send(own, key, key as never);
        }),
      script: () => send(job, "again", { _tag: "@wake" }),
    };
    for (const [by, to, who] of [
      ["person", job, "worker"],
      ["person", typed, "other"],
      ["program", job, "worker"],
      ["program", typed, "other"],
      ["script", job, "worker"],
    ] as const) {
      w.looks.length = 0;
      yield* readers[by](to, by + "-" + who);
      const seen = () => w.looks.filter((look) => look.who === who);
      yield* until(() => seen().length > 0, by + " reads " + who);
      const keys = [...base("read"), ...keysOf(who === "worker" ? worker : other)].toSorted();
      for (const look of seen())
        expect(look, by + " reads " + who).toMatchObject({ at: "output", keys });
    }
  }, Effect.scoped),
  depth,
);

// Plants: leave out the look at the declaration; answer with more than was declared.
it.effect.prop(
  "C4 property: a program finds only the services it declared, and one it was handed answers it only when it declared that one: from a room as from the start file",
  { ...draws, all: Arbitrary.schema(Schema.Boolean), other: held },
  Effect.fnUntraced(function* ({ all, other, ...draw }) {
    const w = watched();
    const lends: Held = { a: true, b: all, c: true };
    const f = yield* lab(draw, {
      names: ["lender", "other"],
      limited: true,
      pack: [
        native("lender", lender(w, "lender", lends), version(1)),
        native("other", w.pair("other", "other", other), version(2)),
      ],
      installer,
    });
    const base = yield* runtimeOn();
    const p = yield* f.open([f.host]);
    const [line] = yield* p.deploy({
      request: EntryId.make("one"),
      deploy: "one",
      source: "from /packs/sample use other\nsummon other as line",
    });
    const from = yield* p.job("lender", "lender");
    const typed = yield* p.job("other", "typed");
    yield* p.work(from, works.look, "lend");
    const roles = needsOf(lends).map(({ contract }) => contract.role);
    yield* until(() => w.lent.size === roles.length, "the services");
    for (const [i, to] of [line!.actual!, typed].entries()) {
      yield* p.work(to, works.look, "ask" + i);
      yield* until(() => w.answers.length >= roles.length, to.name);
      expect(w.answers.splice(0)).toEqual(
        roles.map((role) => ({ role, who: "other", ok: other[role as Role] })),
      );
    }
    exact(w, base, { other: keysOf(other) });
  }, Effect.scoped),
  depth,
);

/** A word whose own code notes what is around it, and whose step that is, each time it is written or read. */
const noting = () => {
  const reads: { readonly keys: readonly string[]; readonly step: string | undefined }[] = [];
  /** The arguments whose own cleanup has not run yet. */
  const open = new Set<object>();
  const note = (around: ReadonlyMap<string, unknown>) => {
    const step = around.get("@kalfa/program/Self") as { name: string } | undefined;
    reads.push({ keys: [...around.keys()], step: step?.name });
  };
  const noted = <A>(value: A) =>
    Effect.contextWith((context: Context.Context<never>) =>
      Effect.sync(() => {
        note(context.mapUnsafe);
        return value;
      }),
    );
  /** A plain check is no effect. It sees whatever fiber runs it. */
  const plain = Schema.makeFilter(() => {
    note(Fiber.getCurrent()?.context.mapUnsafe ?? new Map());
    return true;
  });
  const through = SchemaGetter.transformEffect((text: string) => noted(text));
  // One check before the effect and one after it, whichever way it goes. Only what runs first can run on the caller's own fiber.
  const Plain = Schema.String.pipe(Schema.check(plain));
  const Word = Plain.pipe(Schema.decodeTo(Plain, { decode: through, encode: through }));
  /** The same word as an argument, whose reading also leaves something to clean up. Where it finds no scope for that it dies. */
  const kept = SchemaGetter.transformEffect(
    (text: string) =>
      Effect.gen(function* () {
        const held = {};
        yield* Effect.acquireRelease(
          Effect.sync(() => open.add(held)),
          () => Effect.sync(() => open.delete(held)),
        );
        return yield* noted(text);
      }) as Effect.Effect<string>,
  );
  const Kept = Plain.pipe(Schema.decodeTo(Plain, { decode: kept, encode: through }));
  /** A type of its own. A script's own events keep it, and so its code, where they keep only the plain text of a word. */
  const Mark = Schema.declareConstructor<"mark", "mark">()([], () => () => noted("mark" as const), {
    toCodecJson: () => {
      note(Fiber.getCurrent()?.context.mapUnsafe ?? new Map());
      return Schema.link<"mark">()(Schema.Literal("mark"), SchemaTransformation.passthrough());
    },
  });
  const heard: string[] = [];
  /** Takes a word at its start and in its input, shows the first, and tells it on: once as an event and once as its end. */
  const pair = (name: string, said = Kept) => {
    const word = Schema.Struct({ word: Word });
    const told = Schema.Struct({ word: Word, mark: Mark });
    const declaration = Program.make(name, {
      args: { said },
      inputs: {
        go: word.annotate({ actions: [] }),
        end: word.annotate({ actions: [] }),
      },
      outputs: { said: Word },
      events: { told, over: told },
      startup: { actions: [] },
      needs: [],
    });
    const implementation = Program.implement(declaration, {
      outputs: ({ args }) => Effect.succeed({ said: args.said }),
      inputs: {
        go: ({ word }) =>
          Effect.andThen(
            Effect.sync(() => heard.push(name + ":" + word)),
            Program.emit(declaration, "told", { word, mark: "mark" }),
          ),
        end: ({ word }) => Program.emit(declaration, "over", { word, mark: "mark" }),
      },
    });
    return { declaration, implementation };
  };
  return { reads, heard, pair, open, Word };
};

/** Each time, a word's own code had the runtime's parts around it at most, and no step but that of its own program. */
const alone = (
  n: ReturnType<typeof noting>,
  runtime: ReadonlySet<string>,
  own: (step: string) => boolean,
  when: string,
) => {
  expect(n.reads.length, when).toBeGreaterThan(0);
  expect(n.open.size, when + " left to clean up").toBe(0);
  for (const { keys, step } of n.reads.splice(0)) {
    expect(
      keys.filter((key) => !runtime.has(key)),
      when,
    ).toEqual([]);
    expect(step === undefined || own(step), when + " in " + step).toBe(true);
  }
};
const runtimeKeys = Effect.map(
  runtimeOn(),
  (base) =>
    new Set([...(["init", "step", "output", "read"] as const).flatMap(base), "effect/ParentSpan"]),
);

// Plants: write an argument or an input with what is around the prompt; read the arguments in the room's own step; read those of a start line
// with what is around the deploy.
it.effect.prop(
  "C7 property: the code of a program's arguments and inputs has nothing of a person, a room or a start file around it",
  draws,
  Effect.fnUntraced(function* (draw) {
    const n = noting();
    const f = yield* lab(draw, {
      names: ["worker"],
      // A script reads its steps' arguments in one go, with no scope for them.
      pack: [
        native("worker", n.pair("worker"), version(1)),
        native("plain", n.pair("plain", n.Word), version(1)),
      ],
      scripts: {
        task: [
          "from . use plain",
          "args    --said",
          "inputs  go only.go",
          "        end only.end",
          "outputs finished { word, mark }",
          "plain --said $said as only",
          "@only: over -> finished!",
          "@only: told -> passed",
        ].join("\n"),
      },
      installer,
    });
    const runtime = yield* runtimeKeys;
    const p = yield* f.open([f.host]).pipe(around("opener"));
    const mine = (step: string) => step === "line" || step.startsWith("steps/");
    const check = (when: string) => alone(n, runtime, mine, when);
    n.reads.length = 0;
    const typed = yield* p.job("worker --said hello", "typed").pipe(around("typist"));
    check("a start at the prompt");
    expect(yield* p.line("@typed go --word hello", "go").pipe(around("typist"))).toMatchObject({
      _tag: "accepted",
    });
    yield* until(() => n.heard.length === 1, typed.name);
    check("an input at the prompt");
    const [line] = yield* p
      .deploy({
        request: EntryId.make("one"),
        deploy: "one",
        source: "from /packs/sample use worker\nsummon worker --said hello as line",
      })
      .pipe(around("deployer"));
    expect(line!.status).toBe("started");
    check("a start line");
    const [job] = yield* p
      .deploy({
        request: EntryId.make("two"),
        deploy: "two",
        source: "from /packs/sample use task\nsummon task --said hello as job",
      })
      .pipe(around("deployer"));
    expect(job!.status).toBe("started");
    check("a start line of a script");
  }, Effect.scoped),
  depth,
);

// Plants: write a step's input, an event, the end or the script's own argument with what the script's runner holds.
it.effect.prop(
  "C7 property: the code of a step's arguments, inputs and events has nothing of the script around it",
  draws,
  Effect.fnUntraced(function* (draw) {
    const n = noting();
    const s = yield* awake(
      draw,
      [
        // A script reads its steps' arguments in one go, with no scope for them.
        native("worker", n.pair("worker", n.Word), version(1)),
        script(
          "task",
          [
            "from . use worker",
            "args    --said",
            "inputs  go left.go",
            "        end left.end",
            "outputs finished { word, mark }",
            "worker --said $said as left",
            "worker --said $said as right",
            "@left: told -> @right.go { word: word }",
            "@left: over -> finished!",
            "@right: told -> passed",
            "@right: over -> passed",
          ].join("\n"),
        ),
      ],
      watched().pair("other", "other", nobody),
      { said: "hello" },
    );
    const runtime = yield* runtimeKeys;
    const mine = (step: string) => step !== s.job.name && !step.startsWith("rooms/");
    const check = (when: string) => alone(n, runtime, mine, when);
    // No watcher runs here, so the script is woken until it has taken what its steps told.
    const wakes = <E>(done: Effect.Effect<boolean, E>, what: string) =>
      Effect.gen(function* () {
        for (let i = 0; !(yield* done); i++) {
          if (i === 50) return yield* Effect.die(new Error("not seen: " + what));
          const answer = yield* s.submit(s.job, what + i, { _tag: "@wake" });
          // The job can end between the look and this wake, and only then is it refused. The next look must still see that end.
          if (answer._tag !== "accepted")
            expect(answer, what + i).toEqual({ _tag: "refused", reason: "NoProcess" });
          yield* Effect.repeat(
            Effect.andThen(
              TestClock.adjust(1),
              Effect.promise(() => new Promise((next) => setImmediate(next))),
            ),
            { times: 20 },
          );
        }
      });
    yield* s.send(s.job, "go", { _tag: "go", data: { word: "hello" } });
    yield* wakes(
      Effect.sync(() => n.heard.length === 2),
      "second-step",
    );
    check("a script's step");
    yield* s.send(s.job, "end", { _tag: "end", data: { word: "bye" } });
    yield* wakes(
      Effect.map(read(s.f.ledger, ProcessLedger.streamOf(s.job.name)), (rows) =>
        rows.some(({ type }) => type === "closing" || type === "released"),
      ),
      "end-of-job",
    );
    check("a script's end");
  }, Effect.scoped),
  depth,
);

// Plants: read a step for a connection, at its line or at its look, without what the step is given; write what a connection sends with what the
// room holds.
it.effect.prop(
  "C7 property: the code of a step has nothing of the room, or of whoever types a line, around it when a connection reads it",
  draws,
  Effect.fnUntraced(function* (draw) {
    const n = noting();
    const f = yield* lab(draw, {
      names: ["worker"],
      pack: [native("worker", n.pair("worker"), version(1))],
      installer,
    });
    const runtime = yield* runtimeKeys;
    const p = yield* f.open([f.host]).pipe(around("opener"));
    const check = (when: string) => alone(n, runtime, (step) => step.startsWith("steps/"), when);
    const line = (text: string, key: string) =>
      Effect.map(p.line(text, key).pipe(around("typist")), (answer) =>
        expect(answer, text).toMatchObject({ _tag: "accepted" }),
      );
    // The host looks at a room on its clock.
    const passes = <E>(done: Effect.Effect<boolean, E>, what: string) =>
      Effect.gen(function* () {
        for (let i = 0; !(yield* done); i++) {
          if (i === 2000) return yield* Effect.die(new Error("not seen: " + what));
          yield* TestClock.adjust(20);
          yield* Effect.promise(() => new Promise((next) => setImmediate(next)));
        }
      });
    for (const name of ["left", "right"])
      yield* p.job("worker --said hello", name).pipe(around("typist"));
    yield* line("@left go --word early", "early");
    yield* until(() => n.heard.length === 1, "the first word");
    check("a step alone");
    yield* line("@left: told -> @right.go { word: word }", "wire");
    const [step] = (yield* read(f.ledger, "os/steps")).map(chainOf);
    yield* passes(
      Effect.map(
        read(f.ledger, connectionsOf(step!.body.to.id as typeof Process.Id.Type)),
        (rows) => rows.length === 1,
      ),
      "the connection",
    );
    check("a line that connects");
    yield* line("@left go --word hello", "late");
    yield* passes(
      Effect.sync(() => n.heard.length === 3),
      "the word passed on",
    );
    check("a word that a connection passes on");
    expect(n.heard).toEqual(["worker:early", "worker:hello", "worker:hello"]);
  }, Effect.scoped),
  depth,
);

// Plants: read a job's saved shortest interval, its given value for a reader or its saved default on the fiber that asks; write that value, or the word
// for a type, there.
it.effect.prop(
  "C7 property: the plain checks of a saved interval, of a default and of a value shown to a reader have nothing of who asks around them",
  draws,
  Effect.fnUntraced(function* (draw) {
    const runtime = yield* runtimeKeys;
    const reads: (readonly string[])[] = [];
    const Age = Schema.Duration.check(
      Schema.makeFilter(() => {
        reads.push([...(Fiber.getCurrent()?.context.mapUnsafe.keys() ?? [])]);
        return true;
      }),
    );
    const alone = (when: string) => {
      expect(reads.length, when).toBeGreaterThan(0);
      for (const keys of reads.splice(0))
        expect(
          keys.filter((key) => !runtime.has(key)),
          when,
        ).toEqual([]);
    };
    const offer = { operation: "watch", version: "1", minimum: { argument: "every" } };
    const declaration = { args: { every: Age }, provides: [offer] } as unknown;
    yield* Effect.sync(() =>
      expect(
        shortestInterval(
          offer as unknown as Program.Operation,
          declaration as Program.Declaration,
          { every: wire(5) },
        ),
      ).toEqual(Duration.seconds(5)),
    ).pipe(around("asker"));
    alone("a saved interval");
    const asks = { age: { _tag: "argument", name: "every" } } as unknown;
    yield* Effect.sync(() =>
      expect(
        savedAge(asks as Program.Operation, declaration as Program.Declaration, { every: wire(5) }),
      ).toEqual(Result.succeed(Duration.seconds(5))),
    ).pipe(around("asker"));
    alone("a saved age");
    // The job's runner reads the answer and saves it between these two.
    let between: typeof reads = [];
    const atDefault = (phase: "before" | "after") =>
      Effect.sync(() => {
        const seen = reads.splice(0);
        if (phase === "after") between = seen;
      });
    yield* on(draw, { age: Age, atDefault }, (f) =>
      Effect.gen(function* () {
        yield* f.activate("one", [answer(60)]);
        const job = yield* f.launch(f.borrowed, undefined, { name: "job" });
        expect(yield* f.settled(job.to)).toBe("started");
        reads.splice(0, Infinity, ...between);
        alone("a default");
        const { plan } = f;
        const inspect = answers({
          read: (_, step) =>
            f.ledger
              .transaction((tx) =>
                step({
                  tx,
                  select: () => Option.none(),
                  canRead: () => true,
                  programRoom: () => "home",
                  defaults: () => plan.defaults.map((one) => ({ ...one, answer: Age })),
                }),
              )
              .pipe(Effect.orDie),
        });
        reads.length = 0;
        const seen = yield* inspect.help({ process: job.to.name }, {}).pipe(around("reader"));
        expect(seen).toMatchObject({ args: [{ name: "age", value: "1min" }] });
        alone("a shown value");
        // What a type is, and what a value of it says of itself, is the program's own code too.
        const note = <A>(value: A) => {
          reads.push([...(Fiber.getCurrent()?.context.mapUnsafe.keys() ?? [])]);
          return value;
        };
        const Said = Schema.declare((value: unknown): value is { toJSON: () => string } => !!value);
        const Told = Schema.Duration.pipe(
          Schema.decodeTo(Said, {
            decode: SchemaGetter.transform(() => ({ toJSON: () => note("a while") })),
            encode: SchemaGetter.transform(() => Duration.zero),
          }),
        );
        const shown = answers({
          read: (_, step) =>
            f.ledger
              .transaction((tx) =>
                step({
                  tx,
                  select: () =>
                    Option.some({
                      registration: "shown",
                      version: version(1),
                      room: "home",
                      declaration: Program.make("shown", {
                        args: {},
                        inputs: {},
                        outputs: {},
                        events: {},
                        startup: { actions: [] },
                        needs: [],
                      }),
                      uses: [],
                      defaults: plan.defaults.map((one) => ({
                        ...one,
                        answer: Schema.suspend(() => note(Schema.String)),
                      })),
                    }),
                  canRead: () => true,
                  programRoom: () => "home",
                  defaults: () => plan.defaults.map((one) => ({ ...one, answer: Told })),
                }),
              )
              .pipe(Effect.orDie),
        });
        expect(
          yield* shown.help({ process: job.to.name }, {}).pipe(around("reader")),
        ).toMatchObject({ args: [{ name: "age", value: '"a while"' }] });
        alone("a shown value of a type of its own");
        const program = { name: "shown", version: "1" };
        expect(yield* shown.help({ program }, {}).pipe(around("reader"))).toMatchObject({
          args: [{ name: "age", type: "Text" }],
        });
        alone("the word for a type");
      }),
    );
  }, Effect.scoped),
  depth,
);

/** A type of one word with no name of its own. Whoever compares it with that word runs its test, which notes what is around it. */
const near = () => {
  const reads: { readonly what: string; readonly keys: readonly string[] }[] = [];
  const Near = (what: string) =>
    Schema.declare((value: unknown): value is "mark" => {
      reads.push({ what, keys: [...(Fiber.getCurrent()?.context.mapUnsafe.keys() ?? [])] });
      return value === "mark";
    });
  return { reads, Near };
};

// Plants: compare what a program offers with what a step needs, or with a default, on the fiber that asks; check the paths of a start there.
it.effect.prop(
  "C7 property: the plain checks of what one program offers and another needs have nothing around them of whoever chose the program",
  draws,
  Effect.fnUntraced(function* (draw) {
    const { reads, Near } = near();
    const Word = Schema.Literal("mark");
    const Told = Near("told");
    const [need] = needs;
    const asked = {
      ...need.contract,
      input: Word,
      answer: Near("answer"),
      events: { said: Near("event") },
    };
    const contract = asked as unknown as typeof need.contract;
    type Field = Program.Declaration["args"][string];
    const mark = (field: Field) => Schema.Struct({ mark: field }).annotate({ actions: [] });
    interface Parts {
      readonly args?: Program.Declaration["args"];
      readonly needs?: readonly (typeof need)[];
      readonly provides?: NonNullable<Program.Declaration["provides"]>;
      /** The mark its one event tells, and the mark its one input takes. */
      readonly told?: Field;
      readonly takes?: Field;
    }
    const program = (
      name: string,
      { args = {}, needs = [], provides = [], told, takes = Word }: Parts,
    ) => {
      const declaration = Program.make(name, {
        args,
        inputs: { go: mark(takes) },
        outputs: {},
        events: (told ? { told: mark(told) } : {}) as Program.Declaration["events"],
        startup: { actions: [] },
        needs,
        provides,
      });
      const implementation = Program.implement(declaration, { inputs: { go: () => Effect.void } });
      return native(name, { declaration, implementation });
    };
    const provides = [
      { ...asked, input: Near("input"), answer: Word, events: { said: Word } },
      { operation: "mark", version: "1", input: Schema.Struct({}), answer: Word, events: {} },
    ];
    const f = yield* lab(draw, {
      names: ["good", "other"],
      needs: [{ ...need, contract }],
      serving: ["good"],
      pack: [
        program("good", { told: Word, takes: Near("sent"), provides }),
        program("other", { told: Told, provides }),
        program("asks", { needs: [{ ...need, contract }] }),
        program("marked", { args: { mark: Near("default") } }),
        program("hears", { takes: Told }),
        program("says", { told: Word }),
      ],
      scripts: {
        task: "from . use asks\ninputs go only.go\nasks as only",
        defaults:
          "use @config\nfrom . use marked\ninputs go m.go\nargs --mark = @config.mark\nmarked --mark $mark as m",
        reads:
          "use @other\nfrom . use hears, says\ninputs go s.go\nhears as h\nsays as s\n@other: told -> @h.go { mark: mark }\n@s: told -> @other.go { mark: mark }",
        paths: "use @config\nfrom . use reads\ninputs go r.go\nreads with { other: @config } as r",
      },
      roles: { config: "good", other: "other" },
      installer,
    });
    const runtime = yield* runtimeKeys;
    const p = yield* f.open([f.host]).pipe(around("opener"));
    const check = (when: string, ...what: readonly string[]) => {
      const seen = reads.splice(0);
      expect(new Set(seen.map((read) => read.what)), when).toEqual(new Set(what));
      for (const { what, keys } of seen)
        expect(
          keys.filter((key) => !runtime.has(key)),
          when + ": " + what,
        ).toEqual([]);
    };
    const start = (key: string, line: string) =>
      p
        .deploy({
          request: EntryId.make(key),
          deploy: key,
          source:
            "from /packs/sample use good, other, task, defaults, paths\nsummon good as good\nsummon other as other\n" +
            line,
        })
        .pipe(
          around("deployer"),
          Effect.map((reports) => reports.find(({ name }) => line.endsWith(" as " + name))!),
        );
    reads.length = 0;
    const job = yield* start("one", "summon task with { ci: @good } as job");
    expect(job.status).toBe("started");
    check("a start line that chooses a program for a step", "input", "answer", "event");
    // Nothing has accepted an answer of the other program, which is looked at once its type fits.
    const asks = yield* start("two", "summon defaults with { config: @other } as asks");
    expect(asks.reason).toContain("@other has no accepted answer for mark");
    check("a start line that chooses who answers a default", "default");
    // A runner cannot hand on a lent event, which is looked at once the paths are checked.
    const lent = yield* start("three", "summon paths with { config: @good } as lent");
    expect(lent.reason).toContain("cannot deliver a borrowed connection");
    check("a start line of a script with paths", "told", "sent");
    const { sendDoor } = yield* f.bind([f.host]);
    const { name, id, room } = job.actual!;
    yield* p.p
      .submit({ name, id, room, computer: f.computer }, delivery("wake"), {
        _tag: "@wake",
      })
      .pipe(
        Effect.provideService(SendDoor, sendDoor),
        around("sender"),
        Effect.tap((answer) =>
          Effect.sync(() => expect(answer).toMatchObject({ _tag: "accepted" })),
        ),
      );
    yield* until(() => reads.length > 0, "the job's step");
    check("a job that looks its provider up", "input", "answer", "event");
    for (const program of ["good", "other"]) yield* p.job(program, "my-" + program);
    const prompt = yield* p.p
      .fabsh({
        packs: f.packs,
        script: ({ name }) =>
          Effect.succeed(f.installation.entries.get("/packs/sample/" + name)!.declaration),
      })
      .prompt("/public")
      .pipe(Effect.provideService(SendDoor, sendDoor), around("typist"));
    const type = (text: string) =>
      prompt
        .line(text, delivery(text.replaceAll(/[^a-z]/gu, "")))
        .pipe(Effect.provideService(SendDoor, sendDoor), around("typist"));
    yield* type("from /packs/sample use task, defaults, paths");
    reads.length = 0;
    expect(yield* type("task with { ci: @my-good } as typed")).toMatchObject({ _tag: "accepted" });
    check("a line that chooses a program for a step", "input", "answer", "event");
    expect(yield* type("defaults with { config: @my-other } as asked")).toMatchObject({
      fault: { explanation: expect.stringContaining("@my-other has no accepted answer for mark") },
    });
    check("a line that chooses who answers a default", "default");
    expect(yield* type("paths with { config: @my-good } as passed")).toMatchObject({
      fault: { code: "unsupported" },
    });
    check("a line of a script with paths", "told", "sent");
  }, Effect.scoped),
  // A draw changes only names here, and each one starts a project and its jobs.
  few,
);

// Plant: run the registry in the scope of whoever opens the project.
it.effect(
  "C9 scenario: an open that fails after its processes began leaves nothing of them in its caller's scope",
  () =>
    Effect.gen(function* () {
      const file = yield* fileOf;
      const program = Program.make("waits").pipe(Program.inputs(Schema.Int, () => Effect.void));
      // The open looks at `shell` more than once, and the last time is after its registry is open.
      let looks = 0;
      let last = Infinity;
      const options = {
        ...installation(file, () => Effect.void),
        programs: [program],
        get shell() {
          if (++looks === last) throw new Error("the open fails");
          return {};
        },
      } as const;
      yield* Effect.scoped(
        Effect.flatMap(open(options), (p) => p.start(target, { name: target.name, program })),
      );
      last = looks;
      looks = 0;
      const caller = yield* Scope.make();
      const left = () => {
        const { state } = caller;
        if (state._tag !== "Open") return 0;
        return state.finalizers?.size ?? Number(state.finalizer !== undefined);
      };
      const again = open(options).pipe(Scope.provide(caller));
      expect(yield* Effect.flip(again)).toMatchObject({ reason: "program" });
      expect(looks).toBe(last);
      expect(left()).toBe(0);
      // It gave up the file too, and an open that succeeds is one thing to close.
      last = Infinity;
      yield* again;
      expect(left()).toBe(1);
      yield* Scope.close(caller, Exit.void);
    }).pipe(
      Effect.provideService(Door, allowed),
      Effect.provideService(SendDoor, isolated),
      Effect.scoped,
      Effect.provide(NodeServices.layer),
    ),
);

// Plant: leave the look at the installer's answer out.
it.effect.prop(
  "C8 property: a project with a script opens only when its installer gave the tree that a script reads, and saves no start when it does not",
  { ...draws, last: Arbitrary.schema(Schema.Boolean) },
  ({ last, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { pack } = yield* packOf([send]);
      for (const change of pack.changes) yield* f.change(change);
      const { tree, sendDoor } = yield* f.bind(f.chain);
      const plan = yield* Script.prepare(pack, root, "task").pipe(
        Effect.provideService(Tree, tree),
      );
      const file = yield* fileOf;
      // A list like this one keeps no word of what its programs need, so the types let every open below through.
      const scripts = plan.programs.filter((program) => scriptStart(program));
      const steps = plan.programs.filter((program) => !scriptStart(program));
      const all = last ? [...steps, ...scripts] : [...scripts, ...steps];
      const open = (programs: readonly Program.Any[], given: Context.Context<never>) =>
        openWith({ ...f.installed, file, programs, versions: plan.versions }, () =>
          Effect.succeed(given),
        );
      const withTree = Context.make(Tree, tree);
      const saved = Effect.gen(function* () {
        const ledger = yield* disk(file);
        const rows: string[] = [];
        for (const name of yield* Stream.runCollect(ledger.streams("")))
          if (!name.startsWith("os/"))
            for (const { type } of yield* read(ledger, name)) rows.push(name + " " + type);
        return rows;
      }).pipe(Effect.scoped);
      const refused = Effect.gen(function* () {
        const before = yield* saved;
        const error = yield* open(all, installer).pipe(
          Effect.as("opened"),
          Effect.scoped,
          Effect.flip,
        );
        expect(error).toMatchObject({ _tag: "OpenFailed", reason: "program" });
        expect(Redacted.value(error.cause!)).toMatchObject({
          reason: "service",
          path: [Program.binding(scripts[0]!).name, Tree.key],
        });
        expect(yield* saved).toEqual(before);
      });

      // The first open of a file makes it. It holds no script, so it needs no tree.
      yield* Effect.scoped(open(steps, installer));
      yield* seed(file, f.ledger);
      yield* refused;
      const id = yield* Effect.gen(function* () {
        const p = yield* open(all, withTree);
        const prompt = yield* p
          .fabsh({
            packs: new Map([["sample", pack]]),
            script: () => Effect.succeed(plan.declaration),
          })
          .prompt(f.path);
        yield* prompt.line("from /packs/sample use task");
        yield* prompt.line("task as after", delivery("task"));
        const [request] = yield* p.find();
        const step = yield* Effect.repeat(p.step(request!.send), { until: (value) => !!value });
        if (step?.result._tag !== "started") return yield* Effect.die("not started");
        return step.result.to;
      }).pipe(
        Effect.provideService(SendDoor, sendDoor),
        Effect.provideService(Tree, tree),
        Effect.scoped,
      );
      // With a job of the script to take back, nothing of it runs again.
      yield* refused;
      const again = yield* Effect.scoped(
        Effect.flatMap(open(all, withTree), (p) => p.whereis(id.name)),
      );
      expect(Option.getOrUndefined(again)?.id).toBe(id.id);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// Plant: swap the two in `known`.
it("pinned: a program gets the host's own service, also when the installer returned one for the same need", () => {
  const { service, contract } = offered[0]!;
  const supplied = (n: number) =>
    Context.make(service, { contract, call: () => Effect.succeed(n) });
  const declaration = Program.make("asks", {
    args: {},
    inputs: {},
    outputs: {},
    events: {},
    startup: { actions: [] },
    needs: [{ service, contract }],
  });
  const implementation = Program.implement(declaration, { inputs: {} });
  const program = Result.getOrThrow(
    Program.bind({ declaration, implementation }, { name: "/bin/asks" }),
  );
  const [installer, host] = [supplied(1), supplied(2)] as unknown as Context.Context<never>[];
  const given = contextOf({ installer: installer!, host: host! }, Context.empty())(program);
  expect(Context.getOption(given, service)).toEqual(Context.getOption(host!, service));
});
