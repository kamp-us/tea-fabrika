import { expect } from "@effect/vitest";
import { Ledger, RemoteLedger, StorageFailed, Unreachable, type Entry } from "@kalfa/ledger";
import { Process, Program, Tool } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Layer,
  Option,
  Queue,
  Redacted,
  Result,
  Schema,
  Scope,
} from "effect";

import { Script, Tree } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { build, native, root, script, version } from "./Pack.test-support.ts";
import { lab, read, wrap } from "./Send.test-support.ts";
import { commands, ScriptHost } from "./Send.ts";
import { closing } from "./Still.test-support.ts";

/** What a `source` can do in one step beside its words. Each saves messages of its own, which are applied after the step's answer is saved. */
export const Act = Schema.Literals(["tool", "timer", "defer"]);
type Act = typeof Act.Type;
const peek = Tool.make("peek", {
  parameters: Schema.Struct({}),
  success: Schema.Int,
  execute: () => Effect.succeed(1),
});
/** Its answer comes only when a law sends one. */
const later = Tool.deferred("later", { parameters: Schema.Int, execute: () => Effect.void });
const input = Schema.Struct({
  head: Schema.String,
  count: Schema.Int,
  acts: Schema.optionalKey(Schema.Array(Act)),
}).annotate({ actions: [] });
const commit = Schema.Struct({ commit: Schema.String });
const blank = { args: {}, outputs: {}, startup: { actions: [] }, needs: [] };
const source = Program.make("source", {
  ...blank,
  inputs: {
    report: input,
    cancel: input,
    reset: input,
    "@later": later.answer.annotate({ actions: [] }),
  },
  events: {
    passed: Schema.Struct({ head: Schema.String }),
    canceled: Schema.Struct({}),
    fresh: Schema.Struct({}),
  },
});
const target = Program.make("target", {
  ...blank,
  inputs: {
    check: commit.annotate({ actions: [] }),
    inspect: commit.annotate({ actions: ["review"] }),
  },
  events: {},
});
export const send = "@sink.check { commit: head }";
export const review = "@audit.examine { commit: head }";
const wake = { _tag: "@wake" };
// A private audit can occupy any slot, including the first.
type Audit = "local" | boolean | number;
const auditSlot = (audit: Audit) => (typeof audit === "number" ? audit : 3);
export const packOf = Effect.fnUntraced(function* (
  routes: readonly string[],
  cancel = "stopped!",
  audit: Audit = "local",
  init?: Effect.Effect<void, string>,
) {
  const slots = ["source as left", "source as right", "target as sink"];
  const separate = audit === true || typeof audit === "number";
  if (audit !== false) slots.splice(auditSlot(audit), 0, "alias as audit");
  const ordinary: string[] = [];
  const reviews: string[] = [];
  const delivered = yield* Queue.unbounded<void>();
  const record = (calls: string[], value: string) =>
    Effect.gen(function* () {
      calls.push(value);
      yield* Queue.offer(delivered, undefined);
    });
  const received = (checks: number, inspections = 0) =>
    Effect.gen(function* () {
      while (ordinary.length < checks || reviews.length < inspections) yield* Queue.take(delivered);
    });
  const pack = yield* build([
    native("source", {
      declaration: source,
      implementation: Program.implement(source, {
        // Only a pack that asks for one has an init, since an init saves its own journal rows.
        ...(init ? { init: () => init } : {}),
        inputs: {
          report: ({ head, count, acts = [] }) =>
            Effect.gen(function* () {
              for (const act of acts) {
                if (act === "tool") yield* peek({});
                else if (act === "timer") yield* Process.startTimer("1 second");
                else yield* later(1);
              }
              for (let i = 0; i < count; i++) yield* Program.emit(source, "passed", { head });
            }),
          cancel: () => Program.emit(source, "canceled", {}),
          reset: () => Program.emit(source, "fresh", {}),
          "@later": () => Effect.void,
        },
        timeout: () => Effect.void,
      }),
    }),
    native(
      "target",
      {
        declaration: target,
        implementation: Program.implement(target, {
          inputs: {
            check: ({ commit }) => record(ordinary, commit),
            inspect: ({ commit }) => record(reviews, commit),
          },
        }),
      },
      version(2),
    ),
    script(
      separate ? "private/alias" : "alias",
      "from /packs/sample use target\ninputs examine worker.inspect\ntarget as worker",
    ),
    script(
      "task",
      [
        audit === "local" ? "from . use source, target, alias" : "from . use source, target",
        ...(separate ? ["from /packs/sample/private use alias"] : []),
        "inputs report left.report",
        "       cancel right.cancel",
        ...(audit !== false ? ["       request audit.examine"] : []),
        "       timeout sink.check",
        "       refill right.reset",
        "       unrelated left.reset",
        "outputs stopped {}",
        ...slots,
        ...routes.map((target) => "@left: passed -> " + target),
        "@left: fresh -> fresh",
        "@left: canceled -> stopped!",
        "@right: passed -> @sink.check { commit: head }",
        "@right: fresh -> fresh",
        "@right: canceled -> " + cancel,
      ].join("\n"),
    ),
  ]);
  return { pack, ordinary, reviews, received };
});

export const success = Schema.Struct({
  record: Schema.Struct({
    id: Schema.String,
    msg: Schema.Struct({
      _tag: Schema.Literal("step_ok"),
      cmd: Schema.Struct({ id: Program.DeliveryId }),
      value: Schema.Struct({
        writes: Schema.Record(Schema.String, Schema.Json),
        events: Schema.optionalKey(Schema.Array(Schema.Json)),
      }),
    }),
  }),
});
const applied = Schema.Struct({ record: Schema.Struct({ sourceId: Schema.String }) });
const written = Schema.Struct({
  counts: Schema.Array(Schema.JsonObject),
  questions: Schema.optionalKey(Schema.Array(Schema.JsonObject)),
  held: Schema.optionalKey(Schema.Array(Schema.JsonObject)),
  choice: Schema.optionalKey(
    Schema.Struct({
      trigger: Schema.JsonObject,
      sends: Schema.Array(Schema.Struct({ local: Program.DeliveryId })),
      skipped: Schema.Array(Program.DeliveryId),
      branches: Schema.Array(Schema.JsonObject),
    }),
  ),
  reviews: Schema.Array(Schema.JsonObject),
  actions: Schema.Array(Schema.JsonObject),
  timer: Schema.optionalKey(Process.Ref),
  waiting: Schema.optionalKey(Schema.JsonObject),
});
export const saves = (rows: readonly Entry[]) =>
  rows.flatMap(({ body, position }) => {
    if (!Schema.is(success)(body) || !body.record.msg.value.writes.script) return [];
    const { msg, id } = body.record;
    return [
      {
        position,
        step: msg.cmd.id,
        value: msg.value,
        applied: rows.find(
          (r) =>
            r.type === "applied" && Schema.is(applied)(r.body) && r.body.record.sourceId === id,
        )?.position,
        state: Schema.decodeUnknownSync(written)(msg.value.writes.script),
      },
    ];
  });
export const stream = ({ name, id }: { name: string; id: string }) => "journal/" + name + "#" + id;
export const message = (_tag: string, head: string, count = 1, acts: readonly Act[] = []) => ({
  _tag,
  data: { head, count, ...(acts.length && { acts }) },
});
/** The answers of a process that are saved and that no row says are applied. */
export const unapplied = (rows: readonly Entry[]) => {
  const over = new Set(
    rows.flatMap(({ body }) => (Schema.is(applied)(body) ? [body.record.sourceId] : [])),
  );
  return rows.filter(({ body }) => Schema.is(success)(body) && !over.has(body.record.id));
};

/**
 * Look until something is there, and answer it. A look may wait for a signature or a hash. Those take real time, which neither a yield nor the
 * test clock gives, so this waits in real time and never counts looks. `turn` runs between two looks, such as a step of the test clock.
 * It keeps looking, so it does not notice a wake that comes late. W1 in `Watcher.test.ts` holds that. `seen` says what was there when it gave up.
 */
export const comes = <A, E, R, E2 = never, R2 = never>(
  what: string,
  look: Effect.Effect<Option.Option<A>, E, R>,
  turn: Effect.Effect<void, E2, R2> = Effect.void as Effect.Effect<void, E2, R2>,
  seen: Effect.Effect<string> = Effect.succeed(""),
) =>
  Effect.gen(function* () {
    const limit = performance.now() + 40_000;
    for (;;) {
      const found = yield* look;
      if (Option.isSome(found)) return found.value;
      if (performance.now() > limit) {
        const there = yield* Effect.catchCause(seen, (cause) =>
          Effect.succeed("\nand what was there cannot be read: " + Cause.pretty(cause)),
        );
        return yield* Effect.die(new Error(`waited 40 seconds for ${what}${there}`));
      }
      yield* turn;
      yield* Effect.promise(() => new Promise<void>((done) => setTimeout(done, 5)));
    }
  });
export const observeOn =
  (ledger: Ledger["Service"]) =>
  <A, E, R>(name: string, read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
    Effect.gen(function* () {
      for (;;) {
        const after = yield* ledger.transaction((tx) => tx.head(name).revision);
        const value = yield* read;
        if (done(value)) return value;
        yield* ledger.wait(name, after);
      }
    });
/** Waits until the answer to one delivery is saved and applied, and gives the whole journal. */
export const appliedOn = (ledger: Ledger["Service"], name: string, key: string) =>
  observeOn(ledger)(name, read(ledger, name), (history) => {
    const found = history.find(
      ({ body }) => Schema.is(success)(body) && body.record.msg.cmd.id === key,
    );
    if (!found || !Schema.is(success)(found.body)) return false;
    const source = found.body.record.id;
    return history.some(
      ({ body, type }) =>
        type === "applied" && Schema.is(applied)(body) && body.record.sourceId === source,
    );
  });
export const published = (rows: readonly Entry[]) => {
  const confirmed = new Set(
    rows.flatMap((r) =>
      r.type === "applied" && Schema.is(applied)(r.body) ? [r.body.record.sourceId] : [],
    ),
  );
  return rows.filter(
    ({ body }) =>
      Schema.is(success)(body) && body.record.msg.value.events && confirmed.has(body.record.id),
  );
};

export const setup = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  routes: readonly string[],
  cancel?: string,
  audit: Audit = "local",
  init?: Effect.Effect<void, string>,
  /** Programs that no script here starts, but whose jobs may still be sent something. */
  others: readonly Program.Any[] = [],
) {
  const sample = yield* packOf(routes, cancel, audit, init);
  const view = yield* lab(draw);
  for (const change of sample.pack.changes) yield* view.change(change);
  const plan = yield* Script.prepare(sample.pack, root, "task").pipe(
    Effect.provideService(Tree, yield* view.browser()),
  );
  const f = yield* lab(draw, [...plan.programs, ...others]);
  for (const change of sample.pack.changes) yield* f.change(change);
  const { runner, ledger, computer, project, guest } = f;
  const outage = { owner: "", read: "", skip: 0 };
  const intermittent = (ledger: Ledger["Service"], read: string) =>
    Ledger.of({
      ...ledger,
      transaction: (step) =>
        Effect.gen(function* () {
          if (
            outage.read === read &&
            (yield* ProcessLedger.Recipient) === outage.owner &&
            outage.skip-- === 0
          ) {
            const cause = Redacted.make("offline");
            return yield* Effect.fail(
              draw.order ? new StorageFailed({ cause }) : new Unreachable({ cause }),
            );
          }
          return yield* ledger.transaction(step);
        }),
    });
  const p = commands(
    intermittent(runner, "authority"),
    { place: computer, project },
    [guest],
    plan.programs,
    f.root,
    Context.make(Ledger, ledger),
  );
  const controls = {
    outage,
    missing: "",
    /** The journal whose next step gets its answer saved, and then fails to save that it is applied. */
    unapplied: "",
    hold: "",
    dispatch: -1,
    awaitReview: false,
    /** What a script's saved turn becomes before it is written, for a journal this build would not write. */
    rewrite: (body: typeof success.Type): Schema.Json => body as Schema.Json,
    arrived: yield* Deferred.make<void>(),
    resume: yield* Deferred.make<void>(),
  };
  const pause = Effect.gen(function* () {
    yield* Deferred.succeed(controls.arrived, undefined);
    yield* Deferred.await(controls.resume);
  });
  let answered: string | undefined;
  // Stop outside a transaction, on either side of saving the answer.
  const remote = RemoteLedger.of({
    ...runner,
    append: (name, key, entry, options) => {
      const { body } = entry;
      if (name === controls.unapplied) {
        if (Schema.is(success)(body)) answered = body.record.id;
        if (Schema.is(applied)(body) && body.record.sourceId === answered) {
          controls.unapplied = "";
          return Effect.fail(new StorageFailed({ cause: Redacted.make("offline") }));
        }
      }
      if (!name.startsWith("journal/task") || !Schema.is(success)(body))
        return runner.append(name, key, entry, options);
      const save = runner.append(name, key, { ...entry, body: controls.rewrite(body) }, options);
      if (controls.hold === "before") return Effect.andThen(pause, save);
      if (controls.hold === "after") return Effect.tap(save, () => pause);
      return save;
    },
  });
  const scripts = ScriptHost.of({
    ...p.scripts,
    ledger: wrap(intermittent(runner, "owner"), (tx) => ({
      ...tx,
      read: (name, after) =>
        name === controls.missing
          ? { entries: [], next: Option.none() }
          : tx.read(name, after, { limit: 2 }),
    })),
    dispatch: (issuer, action) => {
      const next = p.scripts.dispatch(issuer, action);
      // Arrange the race where the allowed review enters before the later stop.
      if (
        controls.awaitReview &&
        Schema.is(Schema.Struct({ _tag: Schema.Literal("examine") }))(action.message)
      )
        return Effect.andThen(next, sample.received(0, 1));
      return controls.dispatch-- === 0 ? Effect.andThen(pause, next) : next;
    },
  });
  const open = ProcessLedger.recover({
    programs: plan.programs,
    place: computer,
    versions: plan.versions,
    sendFrom: p.sendFrom,
  }).pipe(
    Effect.provideService(ScriptHost, scripts),
    Effect.provideService(Tree, yield* f.browser()),
    Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
    Effect.provideService(RemoteLedger, remote),
  );
  const scope = yield* Scope.fork(yield* Effect.scope);
  const registry = yield* open.pipe(Scope.provide(scope));
  const observe = observeOn(ledger);
  const child = (name: typeof Process.Name.Type) =>
    observe(ProcessLedger.streamOf(name), registry.whereis(name), Option.isSome).pipe(
      Effect.map(Option.getOrThrow),
    );
  const appliedAnswer = (name: string, key: string) => appliedOn(ledger, name, key);
  const room = "public";
  const launch = Effect.fnUntraced(function* (key: string) {
    const name = Process.Name.make("task" + key);
    const spec = Result.getOrThrow(plan.spec(name, room, {}, []));
    const { id } = started(yield* registry.start(spec, { id: key }));
    const to = { name, id, room, computer };
    const submit = (key: string, input: Schema.Json = wake) =>
      f.run(p.submit(to, delivery(key), input));
    yield* submit("start" + key);
    const children = yield* Effect.forEach(plan.children, (_, i) =>
      Effect.gen(function* () {
        const name = Script.childName(id, i);
        return { ...to, name, id: (yield* child(name)).id! };
      }),
    );
    if (audit !== false) yield* child(Script.childName(children[auditSlot(audit)]!.id, 0));
    const rows = read(ledger, stream(to));
    const ready = (key: string) => appliedAnswer(stream(to), key);
    yield* ready("start" + key);
    const publish = Effect.fnUntraced(function* (
      slot: number,
      key: string,
      head: string,
      count = 1,
      input = "report",
      acts: readonly Act[] = [],
    ) {
      const source = children[slot]!;
      const answer = yield* f.run(
        p.submit(source, delivery(key), message(input, head, count, acts)),
      );
      expect(answer._tag).toBe("accepted");
      const history = yield* appliedAnswer(stream(source), key);
      return history.find(
        ({ body }) => Schema.is(success)(body) && body.record.msg.cmd.id === key,
      )!;
    });
    const inbox = (slot: number) => read(ledger, "inbox/" + children[slot]!.name);
    return { to, children, submit, rows, ready, publish, inbox };
  });
  return {
    ...sample,
    ...f,
    ...(yield* launch("one")),
    launch,
    plan,
    controls,
    registry,
    appliedAnswer,
    unblock: Deferred.succeed(controls.resume, undefined),
    paused: Deferred.await(controls.arrived),
    reopen: Effect.andThen(closing(Scope.close(scope, Exit.void)), open),
  };
});
