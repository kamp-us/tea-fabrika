// S10 on a real project file, under the project's own runner: the step waits in the open, and people pause, stop and kill its script.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as pending_updates from "@kalfa/fabrika/tickets/pending_updates";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Script, SendDoor, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Clock, Context, Duration, Effect, FileSystem, Layer, Schema, Stream } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { computer, database, mounted, place, project, read } from "./CI.test-support.ts";
import { checkedBy, filer, until } from "./TicketSync.project.test-support.ts";
import { tracker } from "./Tracker.ts";

const look = Duration.millis(20);
const hour = Duration.hours(1);
const pace = { look, retry: hour, retryAtMost: hour, offerAtMost: 100 };
const provider = Process.Id.make("00000000-0000-4000-8000-0000000000b1");
/** Stands in for `sync_tickets`, with the one step this law is about and no borrowed process. */
const script = `from . use pending_updates

pending_updates as updates

@updates: pending -> pending
@updates: held    -> held
`;
const versions = {
  old: ProgramVersion.make("1".repeat(64)),
  new: ProgramVersion.make("2".repeat(64)),
};
type Age = keyof typeof versions;

/** One pack that holds the same step in two versions, each with its own script. */
const packed = assemble(
  "fabrika",
  (["old", "new"] as const).flatMap((age) => [
    {
      path: age + "/pending_updates.fab.ts",
      version: versions[age],
      load: Effect.succeed({ ...pending_updates, version: versions[age] }),
    },
    { path: age + "/sync.fab", bytes: new TextEncoder().encode(script) },
  ]),
);

const scene = Effect.gen(function* () {
  const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const file = dir + "/project.db";
  const pack = yield* packed;
  const { caller } = yield* mounted(file, pack, true);
  const senders = [caller] as const;
  const door = SendDoor.bound(project, place, senders);
  const host = tracker();
  let holder: Ledger["Service"] | undefined;
  const reading = <A, E>(use: (tree: Tree["Service"]) => Effect.Effect<A, E>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = holder
          ? Layer.succeed(Ledger, holder)
          : Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)));
        const layer = Tree.layer({ project, computer: place, senders });
        const built = yield* Effect.orDie(Layer.build(layer.pipe(Layer.provide(ledger))));
        return yield* use(Context.get(built, Tree));
      }),
    );
  const tree = Tree.of({
    open: (...args) => reading((at) => at.open(...args)),
    resume: (...args) => reading((at) => at.resume(...args)),
    check: (...args) => reading((at) => at.check(...args)),
  });
  const plans = {
    old: yield* Script.prepare(pack, "/packs/fabrika/old", "sync").pipe(
      Effect.provideService(Tree, tree),
    ),
    new: yield* Script.prepare(pack, "/packs/fabrika/new", "sync").pipe(
      Effect.provideService(Tree, tree),
    ),
  };
  let looks = 0;
  const updates = (ledger: Ledger["Service"]) =>
    Context.make(pending_updates.PendingUpdates, {
      contract: pending_updates.pending,
      call: (input) =>
        Effect.gen(function* () {
          const process = yield* ProcessLedger.Recipient;
          const delivery = yield* ProcessLedger.currentDelivery;
          if (!process || !delivery) return yield* Effect.die("no step");
          const [row] = yield* read(ledger, ProcessLedger.streamOf(delivery.name));
          const writer = Schema.decodeUnknownSync(Schema.Struct({ version: ProgramVersion }))(
            row!.body,
          ).version;
          const origin = {
            project,
            computer: place,
            process,
            name: delivery.name,
            delivery: input.id,
            writer,
            provider,
          };
          const bound = yield* host.sync.bindPending(origin, pace);
          return yield* bound.call(input);
        }).pipe(Effect.orDie, Effect.provideService(Ledger, ledger)),
    });
  const open = Effect.gen(function* () {
    let opened: Ledger["Service"] | undefined;
    const runner = yield* Node.openWith(
      {
        file,
        computer,
        senders,
        programs: [...plans.old.programs, ...plans.new.programs],
        versions: new Map([...plans.old.versions, ...plans.new.versions]),
      },
      ({ ledger }) =>
        Effect.sync(() => {
          holder = ledger;
          opened = checkedBy(host, ledger, () => void looks++);
          return Context.add(updates(opened), Tree, tree);
        }),
    ).pipe(Effect.provideService(Tree, tree));
    yield* Effect.addFinalizer(() => Effect.sync(() => void (holder = undefined)));
    const ledger = opened!;
    const start = (age: Age) =>
      Effect.scoped(
        Effect.gen(function* () {
          const prompt = yield* runner
            .fabsh({
              packs: new Map([["fabrika", pack]]),
              script: () => Effect.succeed(plans[age].declaration),
            })
            .prompt("/public");
          const imported = yield* prompt.line("from /packs/fabrika/" + age + " use sync");
          if (imported._tag !== "local") return yield* Effect.die(imported);
          const reply = yield* prompt.line("sync as tracker");
          if (reply._tag !== "accepted") return yield* Effect.die(reply);
          const sent = (yield* runner.find()).find(
            ({ decision }) => decision._tag === "accepted" && decision.entry === reply.entry,
          )!;
          const step = yield* until("the start", runner.step(sent.send), (value) => !!value);
          if (step!.result._tag !== "started") return yield* Effect.die(step!.result);
          return step!.result.to;
        }),
      ).pipe(Effect.provideService(SendDoor, door), Effect.provideService(Tree, tree));
    type To = Effect.Success<ReturnType<typeof start>>;
    const alias = Process.Name.make("tracker");
    const local = () => Program.DeliveryId.make(crypto.randomUUID());
    const hold = (action: "pause" | "resume", to: To) =>
      runner.control(action + " @tracker", "prompt", {
        _tag: action,
        name: alias,
        to,
        local: local(),
      });
    const end = (action: "stop" | "kill", to: To) =>
      runner.control(action + " @tracker --yes", "prompt", {
        _tag: "job",
        action,
        name: alias,
        to,
        local: local(),
        choice: { _tag: "fresh" },
      });
    const offers = Effect.map(read(ledger, "tracker-sync/" + project), (rows) =>
      rows.map(({ body }) => Schema.decodeUnknownSync(Offer)(body)),
    );
    const looked = Effect.suspend(() => {
      const from = looks;
      return until(
        "a look",
        Effect.sync(() => looks),
        (now) => now > from + 2,
      );
    });
    const facts = (name: string) =>
      Effect.map(read(ledger, "processes/" + name), (rows) => rows.map(({ type }) => type));
    /** How many rows the project holds. */
    const size = Effect.gen(function* () {
      const streams = yield* Effect.forEach(
        ["processes/", "journal/", "inbox/", "tracker", "os/"],
        (prefix) => Stream.runCollect(ledger.streams(prefix)),
      );
      const all = yield* Effect.forEach(streams.flat(), (stream) => read(ledger, stream));
      return all.flat().length;
    });
    /** Each change the script itself passed on, and in whose name. */
    const passed = ({ name, id }: To) =>
      Effect.map(read(ledger, "journal/" + name + "#" + id), (rows) =>
        rows.flatMap(({ body }) =>
          Schema.is(Passed)(body)
            ? body.record.msg.value.events.map(({ event, metadata }) => ({
                event: event.name,
                ticket: event.data.update.ticket,
                revision: event.data.update.revision,
                identity: metadata.identity,
              }))
            : [],
        ),
      );
    return {
      start,
      hold,
      end,
      file: filer(host, ledger, senders),
      offers,
      looked,
      facts,
      size,
      passed,
      senders,
    };
  });
  return { open };
});
const Offer = Schema.Struct({
  _tag: Schema.Literal("offered"),
  update: Schema.Struct({ ticket: Schema.Int, revision: Schema.Int }),
  step: Schema.Struct({ process: Process.Id, writer: ProgramVersion }),
});
/** A script saves the asker beside an event it passes on. */
const Passed = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      value: Schema.Struct({
        events: Schema.Array(
          Schema.Struct({
            event: Schema.Struct({
              name: Schema.String,
              data: Schema.Struct({
                update: Schema.Struct({ ticket: Schema.Int, revision: Schema.Int }),
              }),
            }),
            metadata: Schema.Struct({ identity: Schema.Json }),
          }),
        ),
      }),
    }),
  }),
});
const run = <A, E>(
  effect: Effect.Effect<A, E, Effect.Services<typeof scene> | import("effect").Scope.Scope>,
) =>
  effect.pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    TestClock.withLive,
  );

// Plants: offer without asking about a pause; look by a saved timer.
it.effect(
  "S10 scenario: a pause during the wait holds a new change until the resume, and a look saves nothing",
  () =>
    run(
      Effect.gen(function* () {
        const app = yield* (yield* scene).open;
        const to = yield* app.start("old");
        yield* app.looked;
        const idle = yield* app.size;
        yield* app.looked;
        expect(yield* app.size).toBe(idle);
        expect(yield* app.hold("pause", to)).toMatchObject({ _tag: "accepted" });
        expect(yield* app.file("one")).toMatchObject({ _tag: "filed", ticket: 1 });
        const paused = yield* app.size;
        yield* app.looked;
        expect(yield* app.offers).toEqual([]);
        expect(yield* app.size).toBe(paused);
        expect(yield* app.hold("resume", to)).toMatchObject({ _tag: "accepted" });
        yield* until("the offer", app.offers, (all) => all.length > 0);
        yield* app.looked;
        expect(yield* app.offers).toMatchObject([{ update: { ticket: 1, revision: 1 } }]);
      }),
    ),
  60_000,
);

// I1. Plant: give a timer's event no asker. Then the script waits for good.
it.effect(
  "I1 scenario: a script passes on each change its step says on a timer once, in the name of whoever started the script, also after its host opens again",
  () =>
    run(
      Effect.gen(function* () {
        const { open } = yield* scene;
        const change = (ticket: number, senders: readonly unknown[]) => ({
          event: "pending",
          ticket,
          revision: 1,
          identity: { _tag: "stamped", senders },
        });
        const to = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* open;
            const to = yield* app.start("old");
            yield* app.file("one");
            yield* until("the first change", app.passed(to), (all) => all.length > 0);
            yield* app.looked;
            expect(yield* app.passed(to)).toEqual([change(1, app.senders)]);
            return to;
          }),
        );
        const app = yield* open;
        yield* app.looked;
        expect(yield* app.passed(to)).toEqual([change(1, app.senders)]);
        yield* app.file("two");
        yield* until("the second change", app.passed(to), (all) => all.length > 1);
        yield* app.looked;
        expect(yield* app.passed(to)).toEqual([change(1, app.senders), change(2, app.senders)]);
      }),
    ),
  60_000,
);

for (const action of ["stop", "kill"] as const)
  for (const age of ["old", "new"] as const)
    // Plant: never tell the host that this step waits on purpose, or refuse to be interrupted.
    it.effect(
      `S10 scenario: a ${action} during the wait ends in time, and a start on the ${age === "old" ? "same" : "new"} version offers the change once`,
      () =>
        run(
          Effect.gen(function* () {
            const app = yield* (yield* scene).open;
            const to = yield* app.start("old");
            yield* app.looked;
            const began = yield* Clock.currentTimeMillis;
            expect(yield* app.end(action, to)).toMatchObject({ _tag: "ending" });
            yield* until("the end", app.facts(to.name), (all) => all.at(-1) === "released");
            // The runner gives a step five seconds. The rest is what the runner itself needs.
            expect((yield* Clock.currentTimeMillis) - began).toBeLessThan(8000);
            yield* app.file("one");
            const next = yield* app.start(age);
            expect(next.id).not.toBe(to.id);
            yield* until("the offer", app.offers, (all) => all.length > 0);
            yield* app.looked;
            expect(yield* app.offers).toMatchObject([
              { update: { ticket: 1, revision: 1 }, step: { writer: versions[age] } },
            ]);
          }),
        ),
      60_000,
    );
