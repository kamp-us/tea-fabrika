// A program that waits for `@wake` does its work when a person starts it, by a line in a room or as a script's step.
// No law here sends `@wake` itself.
import { expect, it } from "@effect/vitest";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Deferred, Effect, Layer, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { status } from "./Fabsh.test-support.ts";
import { none } from "./Given.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { build, native, root, script } from "./Pack.test-support.ts";
import { decisions, mailOf } from "./RoomFlow.test-support.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { id, read } from "./Send.test-support.ts";
import { commands, sentTo } from "./Send.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

type Draw = Parameters<typeof fixture>[0];
const Work = Schema.Struct({ ticket: Schema.Int });
/** Lets the host's own work run between two looks. A law that never sees what it waits for fails by what it expects, not by a hang. */
const until = <A, E, R>(look: Effect.Effect<A, E, R>, ready: (value: A) => boolean, looks = 300) =>
  Effect.gen(function* () {
    for (let left = looks; ; left--) {
      const value = yield* look;
      if (ready(value) || left === 0) return value;
      yield* Effect.promise(() => new Promise((next) => setImmediate(next)));
    }
  });
const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const sent = Schema.decodeUnknownSync(
  Schema.Struct({ to: Schema.Struct({ id: Schema.optionalKey(Process.Id) }) }),
);
const nothing = Schema.Record(Schema.String, Schema.Never).annotate({ actions: [] });

const lab = Effect.fnUntraced(function* (draw: Draw) {
  const worked: { id: string; ticket: number; identity: unknown }[] = [];
  const went: string[] = [];
  const once = Program.make("once", {
    args: { ticket: Schema.NumberFromString },
    inputs: { "@wake": nothing },
    events: { done: Work.annotate({ final: true }) },
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const plain = Program.make("plain", {
    args: {},
    inputs: { go: Work.annotate({ actions: [] }) },
    events: {},
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const pack = yield* build([
    native("once", {
      declaration: once,
      implementation: Program.implement(once, {
        inputs: {
          "@wake": (_, { args }) =>
            Effect.gen(function* () {
              const { id, metadata } = yield* Program.Step;
              worked.push({ id, ticket: args.ticket, identity: metadata.identity });
              yield* Program.emit(once, "done", args);
            }),
        },
      }),
    }),
    native("plain", {
      declaration: plain,
      implementation: Program.implement(plain, {
        inputs: {
          go: () => Effect.flatMap(Program.Step, ({ id }) => Effect.sync(() => went.push(id))),
        },
      }),
    }),
    script(
      "task",
      `from . use once, plain
args --ticket
inputs go second.go
outputs done { ticket }
once --ticket $ticket as first
plain as second
@first: done -> done!`,
    ),
  ]);
  // The plan comes from the pack alone, and the project's admission needs its programs, so one tree is only for preparing.
  const early = yield* fixture(draw);
  for (const change of pack.changes) yield* early.change(change);
  const plan = yield* Script.prepare(pack, root, "task").pipe(
    Effect.provideService(Tree, yield* early.browser()),
  );
  const f = yield* fixture(draw, [...plan.programs, shared.program]);
  for (const change of pack.changes) yield* f.change(change);
  const place = { project: f.project, place: f.computer };
  yield* f.add("public", f.room, f.name);
  const senders = [f.guest] as const;
  const owner = id();
  /** One life of the project host. With `ledger`, a law can lose one of its answers. */
  const open = Effect.fnUntraced(function* (ledger = f.ledger) {
    const raw = Context.make(Ledger, ledger);
    const { runner } = yield* stamped(raw, senders);
    const rooms = roomHost(
      { build: undefined, computer: place, programs: plan.programs, versions: plan.versions },
      runner,
      owner,
      raw,
    );
    const p = commands(runner, place, senders, rooms.programs, owner, raw, rooms);
    const { sendDoor, tree } = yield* f.bind(senders);
    const registry = yield* rooms
      .recover(p.sendFrom, p.scripts, { ...none, installer: Context.make(Tree, tree) })
      .pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, runner),
      );
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(SendDoor, sendDoor));
    const prompt = yield* run(
      p
        .fabsh({
          packs: new Map([["sample", pack]]),
          script: () => Effect.succeed(plan.declaration),
        })
        .prompt(f.path),
    ).pipe(Effect.provideService(Tree, tree));
    const type = (line: string, key?: string) =>
      run(prompt.line(line, key === undefined ? undefined : delivery(key))).pipe(
        Effect.provideService(Tree, tree),
      );
    status(yield* type("from /packs/sample use once, plain, task"), "local");
    return { type, registry };
  });
  const inbox = (name: typeof Process.Name.Type) => read(f.ledger, InboxLedger.streamOf(name));
  /** Waits until this many rows stand in the inbox and gives their messages. */
  const mail = (name: typeof Process.Name.Type, count: number) =>
    until(inbox(name), (rows) => rows.length >= count);
  /** Every send to this process the project saved, a refused one too. */
  const sends = (id: typeof Process.Id.Type) =>
    Effect.map(read(f.ledger), (rows) =>
      rows.map((row) => sent(row.body)).filter(({ to }) => to.id === id),
    );
  const started = Effect.fnUntraced(function* (n: number) {
    const decision = Schema.decodeUnknownSync(
      Schema.Struct({
        to: ProcessLedger.Addressed.fields.to,
        result: Schema.TaggedStruct("started", { to: ProcessLedger.Addressed.fields.to }),
      }),
    )((yield* decisions(f.ledger, n + 1))[n]);
    return decision;
  });
  /** What each message to a process of this program is, as `sentTo` says. */
  const kinds = Effect.fnUntraced(function* (name: string) {
    const [program, version] = [...plan.versions].find(
      ([p]) => Program.binding(p).name === root + "/" + name,
    )!;
    const { sent } = yield* f.ledger.transaction((tx) =>
      sentTo(tx, { name: root + "/" + name, version, program }),
    );
    return yield* Effect.forEach(sent, ({ kind }) => kind);
  });
  return { ...f, plan, open, inbox, mail, sends, started, worked, went, senders, kinds };
});
type Lab = Effect.Success<ReturnType<typeof lab>>;

const finals = (
  f: Lab,
  program: string,
  target: {
    name: typeof Process.Name.Type;
    id: typeof Process.Id.Type;
    owner: typeof Process.Id.Type;
  },
) => {
  const [source, version] = [...f.plan.versions].find(
    ([p]) => Program.binding(p).name === root + "/" + program,
  )!;
  return f.ledger
    .transaction((tx) => ({
      view: ProcessLedger.publications(tx, { ...target, program: source, version }),
    }))
    .pipe(
      Effect.flatMap(({ view }) => view),
      Effect.map((view) => Option.getOrUndefined(view)?.events.map(({ event }) => event) ?? []),
    );
};

/** Every write between the typed line and its result. The answer to one is lost after it was saved, and that life of the host ends. */
const writes = {
  nothing: () => false,
  "the line": (stream) => stream.startsWith("inbox/rooms/"),
  "the start": (stream, type) => stream.startsWith("processes/steps/") && type === "starting",
  "the start message": (stream) => stream.startsWith("inbox/steps/"),
  "the flow's decision": (stream) => stream === "os/steps",
  "the work": (stream) => stream.startsWith("journal/steps/"),
} satisfies Record<string, (stream: string, type: string) => boolean>;

for (const [what, saves] of Object.entries<(stream: string, type: string) => boolean>(writes))
  it.effect.prop(
    "ST1 a typed program that waits for its start message works once and shows its result, across a retry, a restart and a lost reply to " +
      what,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* lab(draw);
        const line = "once --ticket " + draw.id + " as job";
        const lost = yield* Deferred.make<void>();
        const reply = (saved: boolean) =>
          saved ? Effect.andThen(Deferred.succeed(lost, undefined), Effect.never) : Effect.void;
        const source = Ledger.of({
          ...f.ledger,
          append: (stream, id, entry, options) =>
            Effect.tap(f.ledger.append(stream, id, entry, options), () =>
              reply(saves(stream, entry.type)),
            ),
          transaction: (step) =>
            Effect.suspend(() => {
              let saved = false;
              return Effect.tap(
                f.ledger.transaction((tx) =>
                  step({
                    ...tx,
                    append: (stream, id, entry) => {
                      saved ||= saves(stream, entry.type);
                      return tx.append(stream, id, entry);
                    },
                  }),
                ),
                () => reply(saved),
              );
            }),
        });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const host = yield* f.open(source);
            const typed = Effect.gen(function* () {
              const receipt = yield* host.type(line, "first");
              status(receipt, "accepted");
              expect(yield* host.type(line, "first")).toEqual(receipt);
              const { to, result } = yield* f.started(0);
              yield* until(
                finals(f, "once", { ...result.to, owner: to.id }),
                (events) => events.length > 0,
              );
            });
            yield* Effect.raceFirst(typed, Deferred.await(lost));
          }),
        );
        expect(yield* Deferred.isDone(lost)).toBe(what !== "nothing");
        // The next life goes on from what was saved. Nobody types the line again.
        yield* f.open();
        const { to, result } = yield* f.started(0);
        const target = { ...result.to, owner: to.id };
        const events = yield* until(finals(f, "once", target), (events) => events.length > 0);
        expect(events).toEqual([{ _tag: "ending", name: "done", data: { ticket: draw.id } }]);
        expect(new Set(f.worked.map((w) => w.id)).size).toBe(1);
        expect(f.worked[0]).toMatchObject({
          ticket: draw.id,
          identity: { _tag: "stamped", senders: f.senders },
        });
        const mail = yield* f.inbox(result.to.name);
        expect(mail).toHaveLength(1);
        expect(yield* until(f.sends(result.to.id), (rows) => rows.length > 1, 30)).toHaveLength(1);
        expect(yield* f.kinds("once"), "a person starts it").toEqual(["wake"]);
        expect(mailOf(mail[0]!)).toMatchObject({ send: { issuer: to.id }, to: result.to });
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "ST2 a script's step that waits for its start message works once and moves the script on",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const line = "task --ticket " + draw.id + " as job";
      const host = yield* f.open();
      status(yield* host.type(line, "first"), "accepted");
      status(yield* host.type(line, "first"), "accepted");
      const { to, result } = yield* f.started(0);
      // A script looks at its steps again on a timer, so the clock moves.
      const events = yield* until(
        Effect.andThen(
          TestClock.adjust(recheck),
          finals(f, "task", { ...result.to, owner: to.id }),
        ),
        (events) => events.length > 0,
        100,
      );
      expect(events).toMatchObject([{ name: "done", data: { ticket: draw.id } }]);
      expect(f.worked).toHaveLength(1);
      expect(f.worked[0]).toMatchObject({ identity: { _tag: "stamped", senders: f.senders } });
      expect(yield* f.kinds("once"), "a script starts it").toEqual(["wake"]);
      expect(yield* f.kinds("plain"), "it takes no start message").toEqual([]);
      expect(yield* f.inbox(Script.childName(result.to.id, 0))).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "ST3 a program that declares no start message gets only what a person sends it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const host = yield* f.open();
      const [line, go, name] = draw.order
        ? (["plain as job", "@job go --ticket 1", () => undefined] as const)
        : (["task --ticket 1 as job", "@job go --ticket 1", 1] as const);
      status(yield* host.type(line), "accepted");
      const { result } = yield* f.started(0);
      status(yield* host.type(go), "accepted");
      const target = name === 1 ? Script.childName(result.to.id, 1) : result.to.name;
      yield* until(
        Effect.sync(() => f.went.length),
        (n) => n > 0,
      );
      expect((yield* f.mail(target, 1)).map((row) => mailOf(row).message)).toEqual([
        { _tag: "go", data: { ticket: 1 } },
      ]);
      const { id } = Option.getOrThrow(yield* host.registry.whereis(target));
      expect(yield* f.sends(id!)).toHaveLength(1);
      expect(yield* f.kinds("plain")).toEqual(["request"]);
    }).pipe(Effect.scoped),
  depth,
);
