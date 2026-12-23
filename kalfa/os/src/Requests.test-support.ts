import { expect } from "@effect/vitest";
import { EntryId, Ledger, Position, RemoteLedger } from "@kalfa/ledger";
import { Process, Program, State } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Clock, Context, Duration, Effect, Layer, Option, Result, Schema } from "effect";

import { connect } from "./Connection.ts";
import { at as before } from "./Follow.test-support.ts";
import { projectHost } from "./Gateway.ts";
import { Script, Tree } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { build, native, root, script, version } from "./Pack.test-support.ts";
import { interrupt } from "./Posts.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { decisions, setupOwner } from "./RoomFlow.test-support.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { appliedOn, comes, stream } from "./ScriptOrder.test-support.ts";
import { lab, read, wrap } from "./Send.test-support.ts";
import { commands, ScriptHost } from "./Send.ts";
import { until } from "./StartActs.test-support.ts";
import { installation } from "./Versions.ts";

export const missingReply = Effect.fnUntraced(function* (
  draw: Parameters<typeof setupOwner>[0],
  after = true,
) {
  const f = yield* setupOwner(draw);
  const local = yield* f.memory();
  const host = yield* projectHost(f.ledger, f.installed.computer, f.root, f.installed.programs, {
    rooms: local.rooms,
    options: f.options,
  });
  const computer = Effect.gen(function* () {
    const a = yield* laptop(f.owner);
    const prepared = yield* a.home.prepare(f.project, f.owner, f.device);
    const binding = yield* host.register(prepared);
    const link = yield* connect(yield* wire(host), prepared, yield* a.home.signer(prepared));
    const calls = routing({
      ledger: a.ledger,
      computer: { project: f.project, place },
      root: prepared.issuer,
      binding,
      programs: [],
      senders: [binding.sender],
    });
    return { ...a, link, calls };
  });
  const old = yield* computer;
  const lost = interrupt(old.link, "commit", after);
  const prompt = yield* local.prompt(f.path, { remote: old.calls.remote(lost.link) });
  const source = "  ci  --ticket " + draw.id + " as after ";
  expect((yield* prompt.line("from /bin use ci"))._tag).toBe("local");
  expect((yield* prompt.line(source))._tag).toBe("pending");
  const again = Effect.gen(function* () {
    yield* decisions(f.ledger, 1);
    const child = (yield* local.rooms.local(f.room, "after"))!;
    expect((yield* local.exec("@after finish"))._tag).toBe("accepted");
    yield* Effect.repeat(local.registry.whereis(child.to.name), { until: Option.isNone });
    expect((yield* local.exec(f.second))._tag).toBe("accepted");
    yield* decisions(f.ledger, 2);
    const replacement = yield* computer;
    const recorded = interrupt(replacement.link, "receive", false);
    const remote = replacement.calls.remote(recorded.link);
    return { child, replacement, recorded, remote };
  });
  return { f, local, old, lost, source, again };
});

/** Each place a step can have here. */
export const seats = ["first", "second", "deep", "secret", "buried", "alone"] as const;
export type Seat = (typeof seats)[number];
/** What can become of a step that says why it waits. `leaves` is `moves` with the old place let go, and `returns` is `moves` and a new life here. */
export const fates = [
  "waits",
  "answers",
  "refuses",
  "crashes",
  "moves",
  "leaves",
  "returns",
] as const;
/** The ways in which a program's own code goes wrong while the list is made. */
export const faults = [
  "words throw",
  "words give a line break",
  "words give a blank",
  "words give no list",
  "output throws",
  "output stops",
  "output does not fit",
  "output never ends",
] as const;
/** What a faulty program holds, so a law can look for it where it may not be. */
export const sentinel = "private-sentinel";
/** A service of whoever asks for the list, which no program here declares. */
class Asker extends Context.Service<Asker, string>()("@kalfa/os/test/Asker") {}
const Told = Schema.Struct({ seat: Schema.Literals(seats), why: Schema.Array(Schema.String) });

/**
 * Two jobs of a program that says what it waits for. In a script it is the steps `first` and `second`, and `deep` in a script inside that one.
 * A room that can be closed holds the same program as `secret`, and a script with `buried`. Beside them is a step that has an output and no
 * such words. `alone` is a job with no script, and only such a job is held when it is out of restarts.
 */
export const waiting = Effect.fnUntraced(function* (draw: Parameters<typeof lab>[0]) {
  /** Each step whose output or words ran, and each run of the output with no words. */
  const ran: (Seat | undefined)[] = [];
  const quiet: string[] = [];
  /** What an output found of its asker's own services. */
  const handed: string[] = [];
  /** The programs that go wrong from now on. It is no part of their saved state, so the same records can be read both ways. */
  const broken = new Map<Seat, (typeof faults)[number]>();
  /** An output runs with what its program declares alone, so it finds the law's clock here and not in its context. */
  const clock = yield* Clock.Clock;
  /** How long an output takes from now on. */
  const slow = new Map<Seat, Duration.Input>();
  /** The outputs that run now, the most that ever ran at once, and all that began. */
  const work = { now: 0, most: 0, begun: 0 };
  const blank = { args: {}, startup: { actions: [] }, needs: [] };
  const empty = Schema.Struct({}).annotate({ actions: [] });
  const contract = {
    ...blank,
    inputs: { told: Told.annotate({ actions: [] }), answer: empty, refuse: empty, crash: empty },
    events: { answered: Schema.Struct({}).annotate({ final: true }) },
    outputs: {
      now: Program.sayWait(Schema.NullOr(Told), (now) => {
        ran.push(now?.seat);
        if (!now) return [];
        const fault = broken.get(now.seat);
        if (fault === "words throw") throw new Error(sentinel);
        if (fault === "words give a line break") return [...now.why, sentinel + "\n" + sentinel];
        if (fault === "words give a blank") return [...now.why, sentinel, " "];
        if (fault === "words give no list") return sentinel as never;
        return now.why;
      }),
    },
  } as const;
  const Now = State.make("now", { schema: Schema.NullOr(Told), defaultValue: () => null });
  const pair = (name: string) => {
    const declaration = Program.make(name, contract);
    return {
      declaration,
      implementation: Program.implement(declaration, {
        inputs: {
          told: (now) => Now.set(now),
          answer: () => Program.emit(declaration, "answered", {}),
          refuse: () =>
            Program.ask(() => Effect.succeed({ _tag: "failed", reason: "denied" } as const)),
          crash: () => Effect.die(new Error(sentinel)),
        },
        outputs: () =>
          Effect.gen(function* () {
            work.begun++;
            work.most = Math.max(work.most, ++work.now);
            const now = yield* Now;
            ran.push(now?.seat);
            handed.push(...Option.toArray(yield* Effect.serviceOption(Asker)));
            const fault = now ? broken.get(now.seat) : undefined;
            if (fault === "output throws") throw new Error(sentinel);
            if (fault === "output stops") return yield* Effect.interrupt;
            if (fault === "output does not fit") return { now: { [sentinel]: 1 } as never };
            if (fault === "output never ends") return yield* Effect.never;
            const time = now && slow.get(now.seat);
            if (time) yield* clock.sleep(Duration.fromInputUnsafe(time));
            return { now };
          }).pipe(Effect.ensuring(Effect.sync(() => work.now--))),
      }),
    };
  };
  const plain = Program.make("plain", {
    ...blank,
    inputs: {},
    events: {},
    outputs: { now: Schema.Int },
  });
  const service = Program.supervise(
    Result.getOrThrow(Program.bind(pair("waiter"), { name: "service" })),
    {
      restart: ProcessLedger.restartAfter([]),
    },
  );
  const pack = yield* build([
    native("waiter", pair("waiter")),
    native("private/guarded", pair("guarded"), version(4)),
    native(
      "plain",
      {
        declaration: plain,
        implementation: Program.implement(plain, {
          inputs: {},
          outputs: () =>
            Effect.sync(() => {
              quiet.push("output");
              return { now: 1 };
            }),
        }),
      },
      version(2),
    ),
    script("nest", "from . use waiter\nwaiter as deep\n@deep: answered -> answered"),
    script(
      "private/hidden",
      "from /packs/sample use waiter\nwaiter as buried\n@buried: answered -> answered",
    ),
    script(
      "task",
      [
        "from . use waiter, plain, nest",
        "from /packs/sample/private use hidden, guarded",
        "waiter as first",
        "hidden as private",
        "plain as quiet",
        "nest as inner",
        "waiter as second",
        "guarded as secret",
        ...["first", "private", "inner", "second", "secret"].map(
          (step) => `@${step}: answered -> answered`,
        ),
      ].join("\n"),
    ),
  ]);
  const view = yield* lab(draw);
  for (const change of pack.changes) yield* view.change(change);
  const plan = yield* Script.prepare(pack, root, "task").pipe(
    Effect.provideService(Tree, yield* view.browser()),
  );
  const programs = [...plan.programs, service] as const;
  const versions = new Map([...plan.versions, [service, version(3)] as const]);
  const f = yield* lab(draw, programs);
  for (const change of pack.changes) yield* f.change(change);
  const { ledger, runner, guest } = f;
  const place = { project: f.project, place: f.computer };
  const p = commands(runner, place, [guest], programs, f.root, Context.make(Ledger, ledger));
  const registry = yield* ProcessLedger.recover({
    programs,
    place: f.computer,
    versions,
    sendFrom: p.sendFrom,
  }).pipe(
    Effect.provideService(ScriptHost, p.scripts),
    Effect.provideService(Tree, yield* f.browser()),
    Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
    Effect.provideService(RemoteLedger, runner),
  );
  const at = { room: "public", computer: f.computer };
  /** The first row of this type about a process, waited for. */
  const fact = (name: typeof Process.Name.Type, type: string) =>
    comes(
      type + " of " + name,
      Effect.map(read(ledger, ProcessLedger.streamOf(name)), (rows) =>
        Option.fromUndefinedOr(rows.find((row) => row.type === type)),
      ),
    );
  const start = Schema.decodeUnknownSync(ProcessLedger.Started);
  const task = Process.Name.make("task" + draw.id);
  const spec = Result.getOrThrow(plan.spec(task, at.room, {}, []));
  const job = { ...at, name: task, id: started(yield* registry.start(spec, { id: "task" })).id };
  yield* f.run(p.submit(job, delivery("wake"), { _tag: "@wake" }));
  const child = Effect.fnUntraced(function* (owner: typeof job, slot: number) {
    const name = Script.childName(owner.id, slot);
    return { ...at, name, id: start((yield* fact(name, "started")).body).id! };
  });
  const only = Process.Name.make("alone" + draw.id);
  const single = Effect.fnUntraced(function* (name: typeof only) {
    const one = { name, program: service, version: version(3), role: "root" } as const;
    const { id } = started(yield* registry.start({ ...one, room: at.room }, { id: name }));
    return { ...at, name, id };
  });
  const steps: Record<Seat, typeof job> = {
    first: yield* child(job, 0),
    second: yield* child(job, 4),
    deep: yield* child(yield* child(job, 3), 0),
    secret: yield* child(job, 5),
    buried: yield* child(yield* child(job, 1), 0),
    alone: yield* single(only),
  };
  const say = Effect.fnUntraced(function* (
    to: typeof job,
    key: string,
    _tag: string,
    data: Schema.Json,
  ) {
    const sent = yield* f.run(p.submit(to, delivery(_tag + "-" + key), { _tag, data }));
    expect(sent._tag).toBe("accepted");
  });
  const told = Effect.fnUntraced(function* (to: typeof job, key: string, now: typeof Told.Encoded) {
    const { begun } = work;
    yield* say(to, key, "told", now);
    yield* appliedOn(ledger, stream(to), "told-" + key);
    // The process works out its own output after each step. From here on only the list does.
    yield* until(Effect.sync(() => work.begun > begun && work.now === 0));
  });
  /** Tells one step why it waits, and comes back once that is saved. */
  const tell = (seat: Seat, why: readonly string[]) => told(steps[seat], seat, { seat, why });
  /** This many more jobs like `alone`, each told that it waits. */
  const crowd = Effect.fnUntraced(function* (count: number) {
    for (let i = 0; i < count; i++) {
      const to = yield* single(Process.Name.make("crowd" + i + "x" + draw.id));
      yield* told(to, "crowd" + i, { seat: "alone", why: ["the crowd"] });
    }
  });
  const meet = Effect.fnUntraced(function* (seat: Seat, fate: (typeof fates)[number]) {
    if (fate === "waits") return;
    const { id, name } = steps[seat];
    if (fate === "moves" || fate === "leaves" || fate === "returns") {
      const { body } = yield* fact(name, "started");
      const life = start(body);
      const add = (type: string, body: Schema.JsonObject) =>
        runner.append(ProcessLedger.streamOf(name), EntryId.make(type), {
          type,
          body: { _tag: type, ...body },
        });
      yield* add("taken_over", { pid: life.pid });
      if (fate === "returns") yield* add("started", { ...life, pid: life.pid + "-again" });
      if (fate === "leaves") yield* add("released", { process: name, id });
      return;
    }
    yield* say(
      steps[seat],
      seat,
      { answers: "answer", refuses: "refuse", crashes: "crash" }[fate],
      {},
    );
    // A held job has no more lives, and its registration stays.
    yield* fact(name, seat === "alone" && fate === "crashes" ? "ended" : "exited");
  });
  const { read: pin } = yield* (yield* f.browser()).open("/public");
  const { executable } = installation(programs, versions);
  /** The list as this ledger holds it. */
  const listed = (source: typeof runner, query: { readonly job?: string } = {}) =>
    f.run(
      commands(source, place, [guest], programs, f.root, undefined, undefined, executable)
        .inspect({ read: pin, ...query })
        .pipe(Effect.provideService(Asker, sentinel)),
    );
  const inspect = (query?: { readonly job?: string }) => listed(runner, query);
  /** The list in the moment after this step gave its last answer, before its exit was saved. */
  const answered = Effect.fnUntraced(function* (seat: Seat) {
    const { position } = yield* fact(steps[seat].name, "exited");
    return yield* listed(wrap(runner, before(Position.make(position - 1))));
  });
  /** From here on the asker may not read the room that `secret` and the script around `buried` come from. */
  const hide = Effect.gen(function* () {
    const room = (yield* (yield* f.browser()).open(root + "/private")).read.room;
    yield* f.change({ _tag: "restricted", room });
    yield* f.setup(room);
  });
  return {
    ...f,
    task,
    only,
    tell,
    crowd,
    meet,
    inspect,
    answered,
    hide,
    ran,
    quiet,
    handed,
    broken,
    slow,
    work,
  };
});
