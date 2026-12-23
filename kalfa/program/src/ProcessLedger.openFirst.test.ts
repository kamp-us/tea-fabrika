// O1 to O11: what an open waits for. It waits until everything of a restored process's own was read and checked, and never for the world
// outside, so a step or an init that was cut goes on after the open. Every law runs on `@kalfa/ledger/memory`, and moves the clock only
// where it says so: an open that waits for a host never ends here.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { type RemoteLedger, StorageFailed } from "@kalfa/ledger";
import {
  Cause,
  Deferred,
  Duration,
  Effect,
  ErrorReporter,
  Exit,
  Fiber,
  Option,
  Redacted,
  Schema,
  Scope,
} from "effect";
import { TestClock } from "effect/testing";

import { Program, State, Tool } from "./index.ts";
import type { Guard } from "./internal/guard.ts";
import { ProcessLedger } from "./ledger.ts";
import {
  between,
  nameOf,
  pick,
  policyOf,
  SEED,
  settle,
  until,
  untilEffect,
} from "./Process.test-support.ts";
import { run, world } from "./ProcessLedger.acting.test-support.ts";
import { mail, place, ready } from "./ProcessLedger.recover.test-support.ts";
import { entriesOf } from "./ProcessLedger.test-support.ts";

const depth = { arbitrary: { runs: 12, seed: SEED } };

/** How a body asks its host, what the host does meanwhile, and which body it is. An init has no tools. */
const waits = [
  { by: "ask", host: "silent", at: "step" },
  { by: "ask", host: "unavailable", at: "step" },
  { by: "retryWhile", host: "silent", at: "step" },
  { by: "retryWhile", host: "unavailable", at: "step" },
  { by: "deferred", host: "silent", at: "step" },
  { by: "ask", host: "silent", at: "init" },
  { by: "ask", host: "unavailable", at: "init" },
  { by: "retryWhile", host: "silent", at: "init" },
  { by: "retryWhile", host: "unavailable", at: "init" },
] as const;
type Wait = (typeof waits)[number];
const titled = ({ by, host, at }: Wait) => `${by} in ${at} on a host that is ${host}`;
const both = pick([false, true]);
/** A guard lets no init ask twice: nobody stands behind it. */
const guards = ({ host, at }: Wait) =>
  at === "init" && host === "unavailable" ? pick([false]) : both;

type Said = { readonly _tag: "ok" } | { readonly _tag: "unavailable" };
const isBusy = (said: Said): said is { readonly _tag: "unavailable" } =>
  said._tag === "unavailable";
/** The messages whose step ended, in order, as the process saves them. */
const Took = State.make("took", { schema: Schema.Array(Schema.Int), defaultValue: () => [] });
const name = nameOf("desk");
const FIRST = 1;

/** A program whose first step, or whose init, waits for a host until the law lets that host answer with `up`. */
const desk = ({ by, host, at }: Wait, supervised = false) => {
  const up = Deferred.makeUnsafe<void>();
  /** Each call the host got: the delivery and, for a tool, its key and token. */
  const calls: Array<{ readonly from: string; readonly key?: string; readonly token?: string }> =
    [];
  /** What the host did, by the id it was asked with. */
  const work: string[] = [];
  /** What each step that went to its end had saved before it, and its own message. */
  const ended: Array<ReadonlyArray<number>> = [];
  const refused: unknown[] = [];
  /** What the program or the host does in place of an answer. */
  const fate = { death: Effect.void as Effect.Effect<void>, loses: false };
  const answered = (from: string, more: { key?: string; token?: string } = {}) =>
    Effect.suspend((): Effect.Effect<Said> => {
      calls.push({ from, ...more });
      const does = Effect.sync((): Said => {
        // The host knows the id again.
        if (!work.includes(from)) work.push(from);
        return { _tag: "ok" };
      });
      if (fate.loses) return Effect.andThen(does, Effect.never);
      if (host === "unavailable" && !Deferred.isDoneUnsafe(up))
        return Effect.succeed({ _tag: "unavailable" });
      return Effect.andThen(Deferred.await(up), does);
    });
  const later = Tool.deferred("later", {
    parameters: Schema.Int,
    success: Schema.Int,
    execute: (_, key, token) =>
      Effect.flatMap(Effect.serviceOption(Program.Step), (step) =>
        Effect.asVoid(answered(Option.getOrThrow(step).id, { key, token: token.id })),
      ),
  });
  const asks = (from: string) =>
    (by === "ask"
      ? Program.ask(() => answered(from))
      : Program.retryWhile(() => answered(from), isBusy)
    ).pipe(
      Effect.tapError((error) => Effect.sync(() => refused.push(error))),
      Effect.andThen(Effect.suspend(() => fate.death)),
    );
  const body = Program.make("desk").pipe(
    Program.init(() => (at === "init" ? asks("init") : Effect.void)),
    Program.inputs(Schema.Union([Schema.Int, later.answer]), function* (message) {
      if (typeof message !== "number") return;
      const { id } = yield* Program.Step;
      if (by === "deferred") yield* later(message);
      else if (at === "step") yield* asks(id);
      yield* fate.death;
      yield* Took.update((all) => [...all, message]);
      ended.push(yield* Took);
    }),
  );
  const program = supervised ? body.pipe(Program.supervise({ restart: policyOf(1) })) : body;
  return { program, up: Deferred.succeed(up, undefined), calls, work, ended, refused, fate };
};
type Desk = ReturnType<typeof desk>;
const worldOf = (d: Desk, guarded = true, unsaved?: Guard["unsaved"]) =>
  world([d.program], guarded, undefined, undefined, undefined, unsaved);
type World = Effect.Success<ReturnType<typeof worldOf>>;
type Opened = Effect.Success<World["open"]>;

/** An open that answers with no help from the clock. One that waits for the host is still closed after all else has run. */
const opens = <A, E, R>(open: Effect.Effect<A, E, R>) =>
  Effect.raceFirst(
    open,
    Effect.andThen(settle(4_000), Effect.die(new Error("the project is still closed"))),
  );

/** Starts the process, lets its host be asked, and closes the project. */
const cut = Effect.fnUntraced(function* (w: World, d: Desk, { at }: Wait) {
  const { p, close } = yield* w.open;
  const start = p.startChild({ name, program: d.program }, { id: "start" });
  if (at === "init") yield* Effect.forkScoped(start);
  else {
    ready(yield* start);
    yield* w.tell(name, "m" + FIRST, FIRST);
  }
  yield* until(() => d.calls.length > 0, "the host is asked");
  yield* close;
});
/** The open returned, and its step still waits. */
const waiting = Effect.fnUntraced(function* ({ p }: Opened, d: Desk, { at }: Wait) {
  const before = d.ended.length;
  yield* settle();
  expect(d.ended).toHaveLength(before);
  expect(Option.isNone(yield* p.whereis(name)), "it is not ready yet").toBe(true);
  if (at === "step")
    expect(
      yield* p.startChild({ name, program: d.program }, { id: "start" }),
      "the same start says so again",
    ).toMatchObject({ _tag: "started" });
});
const kinds = (w: Pick<World, "facts">) =>
  Effect.map(w.facts(name), (rows) => rows.map((row) => row.type));

// O1. Plant: do not tell the registry that the program's own code begins.
for (const wait of waits)
  it.effect.prop(
    `O1 property: a project opens while a restored process waits for its host, by ${titled(wait)}`,
    { guarded: guards(wait), supervised: both, closes: between(1, 3) },
    ({ guarded, supervised, closes }) =>
      Effect.gen(function* () {
        const d = desk(wait, supervised);
        const w = yield* worldOf(d, guarded);
        yield* cut(w, d, wait);
        for (let n = 0; n < closes; n++) {
          const asked = d.calls.length;
          const life = yield* opens(w.open);
          yield* waiting(life, d, wait);
          expect(d.calls.length, "its step runs again").toBeGreaterThan(asked);
          yield* life.close;
        }
        expect(yield* kinds(w)).toEqual(
          wait.at === "init" ? ["starting"] : ["starting", "started"],
        );
      }).pipe(run, Effect.scoped),
    depth,
  );

// O2. Plants: give a step that runs again a new delivery id; or give its saved request a new key.
for (const wait of waits)
  it.effect.prop(
    `O2 property: that work goes on once the host answers, once and with one id over every close, and the mail sent meanwhile follows it in order, by ${titled(wait)}`,
    { guarded: guards(wait), supervised: both, closes: between(1, 3), lost: both },
    ({ guarded, supervised, closes, lost }) =>
      Effect.gen(function* () {
        const d = desk(wait, supervised);
        const w = yield* worldOf(d, guarded);
        const mine = wait.at === "init" ? "init" : "m" + FIRST;
        // The host can do the work and lose its answer.
        d.fate.loses = lost;
        yield* cut(w, d, wait);
        d.fate.loses = false;
        const sent: number[] = wait.at === "init" ? [] : [FIRST];
        for (let n = 1; n <= closes; n++) {
          const life = yield* opens(w.open);
          yield* waiting(life, d, wait);
          const value = FIRST + n;
          const send = life.p.send(name, value, { id: "m" + value });
          if (wait.at === "step") {
            yield* send;
            sent.push(value);
          } else expect(Exit.isFailure(yield* Effect.exit(send)), "it never started").toBe(true);
          expect(new Set(d.calls.map(({ from }) => from))).toEqual(new Set([mine]));
          if (n < closes) yield* life.close;
          else {
            yield* d.up;
            yield* settle();
            yield* TestClock.adjust("10 seconds");
            yield* untilEffect(life.p.whereis(name), Option.isSome, "it is ready");
            const last = FIRST + closes + 1;
            yield* life.p.send(name, last, { id: "m" + last });
            sent.push(last);
            yield* until(() => d.ended.length >= sent.length, "every message is handled");
            yield* settle();
            yield* life.close;
          }
        }
        expect(d.ended, "each message once, in order").toEqual(
          sent.map((_, n) => sent.slice(0, n + 1)),
        );
        const ids = wait.at === "init" ? ["init"] : sent.map((n) => "m" + n);
        expect(d.work, "the host's work, once for each").toEqual(ids);
        for (const id of ids) {
          const asked = d.calls.filter(({ from }) => from === id);
          expect(new Set(asked.map((call) => JSON.stringify(call))).size, id).toBe(1);
        }
        // Nothing of it runs again.
        const asked = d.calls.length;
        yield* opens(w.open);
        yield* settle();
        expect(d.ended).toHaveLength(sent.length);
        expect(d.calls.slice(asked).map(({ from }) => from)).toEqual(
          // Nobody answered these requests yet, so they go out again.
          wait.by === "deferred" ? ids : [],
        );
      }).pipe(run, Effect.scoped),
    depth,
  );

// O2. Plant: give a saved request a new token when its step runs again.
it.effect.prop(
  "O2 property: a request the host took before the close and one it never took keep their key and token over every open, and each answer is handled once",
  { guarded: both, supervised: both, closes: between(1, 3) },
  ({ guarded, supervised, closes }) =>
    Effect.gen(function* () {
      const up = Deferred.makeUnsafe<void>();
      const requests: Array<{ tool: string; key: string; token: string }> = [];
      const answers: string[] = [];
      let steps = 0;
      const tool = (which: string, host: Effect.Effect<void>) =>
        Tool.deferred(which, {
          parameters: Schema.Int,
          success: Schema.Int,
          execute: (_, key, { id }) =>
            Effect.suspend(() => {
              requests.push({ tool: which, key, token: id });
              return host;
            }),
        });
      const taken = tool("taken", Effect.void);
      const never = tool("never", Deferred.await(up));
      const body = Program.make("desk").pipe(
        Program.inputs(Schema.Union([Schema.Int, taken.answer, never.answer]), function* (message) {
          if (typeof message !== "number") return void answers.push(message.token.tool);
          yield* taken(message);
          yield* never(message);
          steps += 1;
        }),
      );
      const program = supervised ? body.pipe(Program.supervise({ restart: policyOf(1) })) : body;
      const w = yield* world([program], guarded);
      const asked = (which: string) => requests.filter((one) => one.tool === which);
      const first = yield* w.open;
      ready(yield* first.p.startChild({ name, program }, { id: "start" }));
      yield* w.tell(name, "m1", 1);
      yield* until(() => asked("never").length > 0, "both requests");
      yield* first.close;
      for (let n = 1; n <= closes; n++) {
        const life = yield* opens(w.open);
        yield* until(() => asked("never").length > n, "asked again");
        yield* settle();
        expect(steps).toBe(0);
        if (n === closes) {
          yield* Deferred.succeed(up, undefined);
          yield* until(() => steps === 1 && asked("taken").length > 1, "the step ends");
          yield* settle();
        }
        yield* life.close;
      }
      for (const which of ["taken", "never"])
        expect(new Set(asked(which).map((one) => JSON.stringify(one))).size, which).toBe(1);
      expect(asked("taken")[0]!.token).not.toBe(asked("never")[0]!.token);
      const last = yield* opens(w.open);
      for (const which of ["never", "taken"])
        for (const again of ["", "again"])
          yield* w.tell(name, "answer-" + which + again, {
            _tag: "tool_answer",
            token: { tool: which, id: asked(which)[0]!.token },
            result: { _tag: "success", value: 1 },
          });
      yield* until(() => answers.length >= 2, "both answers");
      yield* settle();
      yield* last.close;
      const all = requests.length;
      yield* opens(w.open);
      yield* settle();
      expect(answers).toEqual(["never", "taken"]);
      expect(requests, "nothing is asked any more").toHaveLength(all);
      expect(steps).toBe(1);
    }).pipe(run, Effect.scoped),
  depth,
);

/** What the app's reporter hears while the law runs. */
const hearing = () => {
  const heard: unknown[] = [];
  const reporter = ErrorReporter.layer([
    ErrorReporter.make(({ cause }) => {
      heard.push(Cause.squash(cause));
    }),
  ]);
  return { heard, reporter };
};

// O3. Plant: ask with no limit.
it.effect.prop(
  "O3 property: after the open `Program.ask` still gives up when its minute is over, once, and the next message is handled then",
  { guarded: both, supervised: both, closes: between(1, 3), early: between(1, 59) },
  ({ guarded, supervised, closes, early }) =>
    Effect.gen(function* () {
      const wait = { by: "ask", host: "unavailable", at: "step" } as const;
      const d = desk(wait, supervised);
      const w = yield* worldOf(d, guarded);
      yield* cut(w, d, wait);
      for (let n = 1; n < closes; n++) {
        const life = yield* opens(w.open);
        yield* TestClock.adjust(Duration.seconds(early));
        yield* life.close;
      }
      const life = yield* opens(w.open);
      yield* life.p.send(name, 2, { id: "m2" });
      yield* TestClock.adjust(Duration.seconds(early));
      expect(d.refused, "before its minute is over").toEqual([]);
      yield* TestClock.adjust(Duration.seconds(60 - early));
      expect(d.refused).toMatchObject([{ _tag: "Refused", reason: "unavailable", waited: 60_000 }]);
      const asked = d.calls.length;
      yield* d.up;
      yield* TestClock.adjust("10 seconds");
      yield* until(() => d.ended.length > 0, "the next message");
      yield* life.close;
      yield* opens(w.open);
      yield* settle();
      expect(d.ended).toEqual([[2]]);
      expect(d.calls.slice(asked).map(({ from }) => from)).not.toContain("m1");
      expect(d.refused).toHaveLength(1);
    }).pipe(run, Effect.scoped),
  depth,
);

// O3. Plant: do not report what ends a restored process before it is ready.
it.effect.prop(
  "O3 property: an init that gives up after the open is reported once, and its first start stays for the next open",
  { supervised: both },
  ({ supervised }) => {
    const { heard, reporter } = hearing();
    return Effect.gen(function* () {
      const wait = { by: "ask", host: "unavailable", at: "init" } as const;
      const d = desk(wait, supervised);
      const w = yield* worldOf(d, false);
      yield* cut(w, d, wait);
      const life = yield* opens(w.open);
      yield* TestClock.adjust("59 seconds");
      expect(heard).toEqual([]);
      yield* TestClock.adjust("1 second");
      yield* settle();
      expect(heard).toMatchObject([{ _tag: "Refused", reason: "unavailable" }]);
      expect(yield* kinds(w)).toEqual(["starting"]);
      yield* life.close;
      yield* d.up;
      const again = yield* opens(w.open);
      yield* untilEffect(again.p.whereis(name), Option.isSome, "it starts");
      expect(yield* kinds(w)).toEqual(["starting", "started"]);
      expect(heard).toHaveLength(1);
    }).pipe(run, Effect.scoped, Effect.provide(reporter));
  },
  depth,
);

// A guard lets no init ask twice, so one that is told `unavailable` has already failed.
const lasting = pick(waits.filter(({ at, host }) => at === "step" || host === "silent"));

// O4. Plant: keep a process that was stopped as one whose host was in trouble.
for (const how of ["terminateChild", "stop", "kill"] as const)
  it.effect.prop(
    `O4 property: ${how} ends a restored process for good while it waits for its host`,
    {
      wait: lasting,
      supervised: both,
    },
    ({ wait, supervised }) =>
      Effect.gen(function* () {
        const d = desk(wait, supervised);
        const w = yield* worldOf(d);
        yield* cut(w, d, wait);
        const life = yield* opens(w.open);
        yield* waiting(life, d, wait);
        const ending = yield* Effect.forkScoped(
          how === "terminateChild"
            ? life.p.terminateChild(name, { id: "end" })
            : (yield* w.decide(name)).carry(how),
        );
        yield* settle();
        // The time a step gets to close.
        yield* TestClock.adjust("5 seconds");
        yield* Fiber.join(ending);
        expect((yield* kinds(w)).at(-1)).toBe("released");
        const asked = d.calls.length;
        yield* d.up;
        yield* TestClock.adjust("10 seconds");
        yield* life.close;
        yield* opens(w.open);
        yield* settle();
        expect(d.calls).toHaveLength(asked);
        expect(d.ended).toEqual([]);
      }).pipe(run, Effect.scoped),
    depth,
  );

// O5. Plants: do not report the fault; or save an end whoever is at fault.
for (const whose of ["program", "host"] as const)
  it.effect.prop(
    `O5 property: a restored process that dies after the open by ${whose === "program" ? "its own fault ends once, on record" : "its host's trouble is saved no end, takes mail and goes on at the next open"}, and the fault is reported once`,
    { wait: pick(waits.filter(({ host }) => host === "silent")), guarded: both, supervised: both },
    ({ wait, guarded, supervised }) => {
      const { heard, reporter } = hearing();
      return Effect.gen(function* () {
        const d = desk(wait, supervised);
        const w = yield* worldOf(d, guarded);
        yield* cut(w, d, wait);
        const life = yield* opens(w.open);
        yield* waiting(life, d, wait);
        const dies = Effect.die(new TypeError("boom"));
        d.fate.death = whose === "program" ? dies : ProcessLedger.hostWork(dies);
        expect(heard).toEqual([]);
        yield* d.up;
        yield* until(() => heard.length > 0, "the fault is reported");
        yield* settle(1_000);
        expect(heard).toEqual([new TypeError("boom")]);
        const after = yield* kinds(w);
        const mailed = wait.at === "step" && whose === "host";
        if (mailed) yield* life.p.send(name, 2, { id: "m2" });
        yield* life.close;
        d.fate.death = Effect.void;
        const asked = d.calls.length;
        yield* opens(w.open);
        yield* settle(1_000);
        if (whose === "host") {
          // Under a restart policy each death is saved, with the restart it is owed.
          const ends = ["ended", "answered", "released", ...(supervised ? [] : ["exited"])];
          expect(after.filter((kind) => ends.includes(kind))).toEqual([]);
          expect(d.ended).toEqual(mailed ? [[FIRST], [FIRST, 2]] : []);
          expect((yield* kinds(w)).at(-1)).toBe("started");
        } else {
          expect(after.at(-1)).toBe("released");
          expect(yield* kinds(w), "saved once").toEqual(after);
          expect(d.calls, "it is not tried again").toHaveLength(asked);
        }
        expect(heard).toHaveLength(1);
      }).pipe(run, Effect.scoped, Effect.provide(reporter));
    },
    depth,
  );

// O6. Plants: look for the tools of saved requests only after the step; or look only at the requests of earlier steps.
for (const whose of ["an earlier step", "the cut step itself"] as const)
  for (const change of ["is gone", "takes other parameters"] as const)
    it.effect.prop(
      `O6 property: a saved request of ${whose} whose tool ${change} fails the open before the cut step runs, and the version that made it goes on`,
      { guarded: both, supervised: both },
      ({ guarded, supervised }) =>
        Effect.gen(function* () {
          const up = Deferred.makeUnsafe<void>();
          const ran: string[] = [];
          const over: number[] = [];
          const versionOf = (which: "old" | "new", parameters: Schema.Codec<any, any>) => {
            const later = Tool.deferred("later", {
              parameters,
              success: Schema.Int,
              execute: () => Effect.void,
            });
            const step = Effect.fnUntraced(function* (message: number) {
              ran.push(which);
              if (message === 1 && which === "old") yield* later(message);
              if (message === 2 || whose === "the cut step itself") yield* Deferred.await(up);
              over.push(message);
            });
            const made = Program.make("desk");
            const body =
              which === "new" && change === "is gone"
                ? made.pipe(Program.inputs(Schema.Int, (n) => step(n) as Effect.Effect<void>))
                : made.pipe(
                    Program.inputs(Schema.Union([Schema.Int, later.answer]), (message) =>
                      typeof message === "number" ? step(message) : Effect.void,
                    ),
                  );
            return (
              supervised ? Program.supervise(body as never, { restart: policyOf(1) }) : body
            ) as Program.Any;
          };
          const old = versionOf("old", Schema.Int);
          const w = yield* world([old], guarded);
          const first = yield* w.open;
          ready(yield* first.p.startChild({ name, program: old }, { id: "start" }));
          yield* w.tell(name, "m1", 1);
          if (whose === "an earlier step") yield* w.tell(name, "m2", 2);
          const steps = whose === "an earlier step" ? 2 : 1;
          yield* until(() => ran.length === steps, "the step that is cut");
          yield* settle();
          yield* first.close;
          const facts = yield* kinds(w);
          const changed = yield* world([versionOf("new", Schema.String)], guarded);
          expect(Exit.isFailure(yield* Effect.exit(opens(changed.open))), "the open").toBe(true);
          expect(ran, "the cut step did not run").not.toContain("new");
          expect(yield* kinds(w)).toEqual(facts);
          yield* opens(w.open);
          yield* Deferred.succeed(up, undefined);
          yield* until(() => over.length === steps, "it goes on");
        }).pipe(run, Effect.scoped),
      depth,
    );

// O7. Plant: call a life patient only once it was ready.
for (const out of ["journal/", "processes/"] as const)
  it.effect.prop(
    `O7 property: storage that takes no write to ${out} after the open ends no waiting process: it goes on under a guard that waits, or at the next open`,
    { guarded: both, supervised: both, away: between(1, 30) },
    ({ guarded, supervised, away }) => {
      const { heard, reporter } = hearing();
      const wait = { by: "ask", host: "silent", at: "step" } as const;
      const d = desk(wait, supervised);
      let broken = false;
      const failing = (ledger: RemoteLedger["Service"]): RemoteLedger["Service"] => ({
        ...ledger,
        append: (stream, id, entry, options) =>
          broken && stream.startsWith(out)
            ? Effect.fail(new StorageFailed({ cause: Redacted.make("away") }))
            : ledger.append(stream, id, entry, options),
      });
      const unsaved: Guard["unsaved"] = (_, patient) =>
        patient
          ? Effect.as(Effect.sleep("1 second"), "again" as const)
          : Effect.succeed("failed" as const);
      return run(
        Effect.gen(function* () {
          const w = yield* worldOf(d, guarded, unsaved);
          yield* cut(w, d, wait);
          const life = yield* opens(w.open);
          yield* waiting(life, d, wait);
          broken = true;
          yield* d.up;
          yield* settle(500);
          for (let n = 0; n < away; n++) {
            yield* TestClock.adjust("1 second");
            yield* settle(50);
          }
          expect((yield* kinds(w)).filter((kind) => kind !== "started")).toEqual(["starting"]);
          broken = false;
          yield* TestClock.adjust("1 second");
          yield* settle(500);
          // Only a life with a restart policy can boot again when its step's end was not saved.
          const lasts = guarded && (supervised || out === "processes/");
          expect(Option.isSome(yield* life.p.whereis(name))).toBe(lasts);
          if (!lasts) expect(heard.length, "the fault is reported").toBeGreaterThan(0);
          yield* mail(w.ledger, name, "m2", 2);
          yield* settle(500);
          yield* life.close;
          yield* opens(w.open);
          yield* until(() => d.ended.at(-1)?.includes(2) ?? false, "the next message");
          expect(d.ended.at(-1), "each message counts once").toEqual([FIRST, 2]);
          expect(new Set(d.work)).toEqual(new Set(["m1", "m2"]));
          expect(yield* kinds(w)).not.toContain("released");
        }),
        failing,
      ).pipe(Effect.scoped, Effect.provide(reporter));
    },
    depth,
  );

// O8. Plant: do not wait for the cut step, and the change is refused.
for (const then of [
  "its step ends",
  "it is stopped",
  "it dies of its host's trouble",
  "the project closes",
] as const)
  it.effect.prop(
    `O8 property: a version change asked for while a restored service still waits for its host is answered once ${then}`,
    { early: both },
    ({ early }) => {
      const { reporter } = hearing();
      return Effect.gen(function* () {
        const up = Deferred.makeUnsafe<void>();
        let asked = 0;
        let death: Effect.Effect<void> = Effect.void;
        const made = () =>
          Program.make("desk").pipe(
            Program.inputs(Schema.Int, () =>
              Effect.suspend(() => {
                asked += 1;
                return Effect.andThen(
                  Deferred.await(up),
                  Effect.suspend(() => death),
                );
              }),
            ),
            Program.supervise({ restart: ProcessLedger.restartAfter([]) }),
          );
        const [first, next] = [made(), made()];
        const outer = yield* Effect.scope;
        const open = Effect.gen(function* () {
          const scope = yield* Scope.fork(outer);
          const p = yield* ProcessLedger.recover({
            place,
            programs: [first, next],
            versions: new Map([
              [first, "1"],
              [next, "2"],
            ]),
            installation: {
              waiting: new Set(),
              resolve: (start) => (start.version === "2" ? next : first),
              accepts: () => true,
              build: (program) => (program === next ? "2" : "1"),
            },
          }).pipe(Scope.provide(scope));
          return { p, close: Scope.close(scope, Exit.void) };
        });
        const before = yield* open;
        const { id } = ready(
          yield* before.p.startChild(
            { name, program: first, role: "root", version: "1" },
            { id: "start" },
          ),
        );
        yield* before.p.send(name, 1, { id: "m1" });
        yield* until(() => asked === 1, "the host is asked");
        yield* before.close;
        const life = yield* opens(open);
        let decided = 0;
        const change = yield* Effect.forkScoped(
          life.p.change({
            name,
            id: id!,
            from: "1",
            to: "2",
            program: next,
            decide: () => Effect.sync(() => ((decided += 1), "refused" as const)),
          }),
        );
        if (!early) yield* settle();
        expect(decided, "not before the step is over").toBe(0);
        expect(change.pollUnsafe()).toBeUndefined();
        if (then === "it dies of its host's trouble")
          death = ProcessLedger.hostWork(Effect.die(new Error("trouble")));
        if (then === "it is stopped") {
          const ending = yield* Effect.forkScoped(life.p.terminateChild(name, { id: "end" }));
          yield* settle();
          yield* TestClock.adjust("5 seconds");
          yield* Fiber.join(ending);
        } else if (then === "the project closes") yield* life.close;
        else yield* Deferred.succeed(up, undefined);
        yield* until(() => change.pollUnsafe() !== undefined, "the change is answered");
        expect(yield* Fiber.join(change)).toBe(then === "its step ends");
        expect(decided).toBe(then === "its step ends" ? 1 : 0);
      }).pipe(run, Effect.scoped, Effect.provide(reporter));
    },
    depth,
  );

// O9. Plant: report also when another registry opened the journal again.
it.effect.prop(
  "O9 property: a close, a stop, a kill and another registry that takes the process over are no fault, and nothing is reported",
  { wait: lasting, supervised: both, how: pick(["close", "stop", "kill", "taken over"]) },
  ({ wait, supervised, how }) => {
    const { heard, reporter } = hearing();
    return Effect.gen(function* () {
      const d = desk(wait, supervised);
      const w = yield* worldOf(d);
      yield* cut(w, d, wait);
      const life = yield* opens(w.open);
      yield* waiting(life, d, wait);
      if (how === "close") yield* life.close;
      else if (how === "taken over") {
        const next = yield* opens(w.open);
        yield* d.up;
        yield* untilEffect(next.p.whereis(name), Option.isSome, "it goes on there");
        yield* settle();
      } else {
        const ending = yield* Effect.forkScoped((yield* w.decide(name)).carry(how));
        yield* settle();
        yield* TestClock.adjust("5 seconds");
        yield* Fiber.join(ending);
      }
      yield* settle();
      expect(heard).toEqual([]);
    }).pipe(run, Effect.scoped, Effect.provide(reporter));
  },
  depth,
);

// O10. Plants: give the state's first value for one that does not fit; end the step where it cannot read; report the schema's own error.
for (const what of ["state", "tool answer", "tool error"] as const)
  it.effect.prop(
    `O10 property: a saved ${what} that does not fit the program stays as it was saved, its report names the process and what it could not read but never the value, and a program that fits goes on with the same message once`,
    { guarded: both, supervised: both, mailed: both, later: pick(["mended", "stopped"]) },
    ({ guarded, supervised, mailed, later }) => {
      const { heard, reporter } = hearing();
      return Effect.gen(function* () {
        const up = Deferred.makeUnsafe<void>();
        // The key is a part of the value too, and the schema's own words show it.
        const secret = { "private-key": "private-word" };
        const ran = { tool: 0, asked: 0 };
        const over: unknown[] = [];
        const versionOf = (word: Schema.Codec<any, any>) => {
          const schema = Schema.Record(Schema.String, word);
          const Notes = State.make("notes", { schema, defaultValue: () => ({}) });
          const look = Tool.make("look", {
            parameters: Schema.Int,
            success: schema,
            error: schema,
            execute: () =>
              Effect.suspend(() => {
                ran.tool++;
                return what === "tool error" ? Effect.fail(secret) : Effect.succeed(secret);
              }),
          });
          const body = Program.make("desk").pipe(
            Program.inputs(Schema.Int, function* (n) {
              if (n === 1) return yield* Notes.set(secret);
              const found =
                n === 2 && what !== "state"
                  ? yield* Effect.catch(look(n), Effect.succeed)
                  : yield* Notes;
              ran.asked++;
              yield* Deferred.await(up);
              over.push([n, found]);
            }),
          );
          return supervised ? body.pipe(Program.supervise({ restart: policyOf(1) })) : body;
        };
        const fits = versionOf(Schema.String);
        const w = yield* world([fits], guarded);
        const first = yield* w.open;
        const { id } = ready(yield* first.p.startChild({ name, program: fits }, { id: "start" }));
        // Each life first saves that it opened the journal.
        const saved = Effect.map(entriesOf(w.ledger, "journal/" + name + "#" + id), (rows) =>
          rows.filter((row) => !row.id.startsWith("opened:")),
        );
        yield* w.tell(name, "m1", 1);
        yield* w.tell(name, "m2", 2);
        yield* until(() => ran.asked === 1, "the step that is cut");
        yield* settle();
        yield* first.close;
        const before = yield* saved;

        const unfit = yield* world([versionOf(Schema.Int)], guarded);
        const life = yield* opens(unfit.open);
        yield* until(() => heard.length > 0, "the fault is reported");
        if (mailed) yield* w.tell(name, "m3", 3);
        yield* settle(1_000);
        expect(yield* saved, "nothing is written over it or past it").toEqual(before);
        if (later === "stopped") {
          // Without a host behind it, a stop cannot end a process that died of trouble: it fails, and the process stays.
          const stop: Effect.Effect<void, unknown> = guarded
            ? (yield* unfit.decide(name)).carry("stop")
            : life.p.terminateChild(name, { id: "end" });
          const ending = yield* Effect.forkScoped(Effect.exit(stop));
          yield* settle();
          yield* TestClock.adjust("5 seconds");
          const ended = yield* Fiber.join(ending);
          expect(inspect(ended, { depth: Infinity, customInspect: false })).not.toContain(
            "private",
          );
        }
        yield* life.close;
        expect(heard).toHaveLength(1);
        const told = inspect(heard[0], { depth: Infinity, customInspect: false });
        expect(told).not.toContain("private");
        expect(told).toContain(name);
        expect(told).toContain(what === "state" ? "notes" : "look");

        yield* Deferred.succeed(up, undefined);
        yield* opens(w.open);
        yield* settle(1_000);
        const goesOn = [[2, secret], ...(mailed ? [[3, secret]] : [])];
        expect(over).toEqual(later === "stopped" && guarded ? [] : goesOn);
        expect(ran.tool, "the tool is not asked again").toBe(what === "state" ? 0 : 1);
      }).pipe(run, Effect.scoped, Effect.provide(reporter));
    },
    depth,
  );

// O11. Plant: tell every fault of a process that an open restored, however long ago its cut step ended.
it.effect.prop(
  "O11 property: a restored process whose cut step ended well is as any other that runs: a crash of a later step is no fault of the open, and nothing is reported",
  {
    wait: pick(waits.filter(({ host }) => host === "silent")),
    guarded: both,
    supervised: both,
    restored: both,
    whose: pick(["program", "host"]),
  },
  ({ wait, guarded, supervised, restored, whose }) => {
    const { heard, reporter } = hearing();
    return Effect.gen(function* () {
      const d = desk(wait, supervised);
      const w = yield* worldOf(d, guarded);
      let life: Opened;
      if (restored) {
        yield* cut(w, d, wait);
        life = yield* opens(w.open);
        yield* waiting(life, d, wait);
        yield* d.up;
      } else {
        yield* d.up;
        life = yield* w.open;
        yield* life.p.startChild({ name, program: d.program }, { id: "start" });
      }
      yield* untilEffect(life.p.whereis(name), Option.isSome, "it is ready");
      yield* settle();
      const steps = d.ended.length;
      const dies = Effect.die(new TypeError("boom"));
      let died = 0;
      d.fate.death = Effect.andThen(
        Effect.sync(() => died++),
        whose === "program" ? dies : ProcessLedger.hostWork(dies),
      );
      yield* w.tell(name, "m2", 2);
      yield* until(() => died === (supervised ? 2 : 1), "it dies for the last time");
      yield* settle(1_000);
      expect(d.ended).toHaveLength(steps);
      expect(heard).toEqual([]);
    }).pipe(run, Effect.scoped, Effect.provide(reporter));
  },
  depth,
);
