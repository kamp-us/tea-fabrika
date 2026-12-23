// S10 on a real project file, under the project's own runner: the step waits in the open, and people pause, stop and kill its script.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as pending_updates from "@kalfa/fabrika/tickets/pending_updates";
import { child, EntryId, EntryName, Ledger, Revision } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Script, SendDoor, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Clock,
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Result,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { computer, database, mounted, place, project, read } from "./CI.test-support.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";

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

const until = <A, E, R>(what: string, found: Effect.Effect<A, E, R>, fits: (value: A) => boolean) =>
  Effect.repeat(found, { until: fits, schedule: Schedule.spaced("20 millis") }).pipe(
    Effect.timeoutOrElse({
      duration: "20 seconds",
      orElse: () => Effect.die(new Error("never came: " + what)),
    }),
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
  /** The project's own Ledger, with Tracker's check on its rows. A project can't install that check yet (4206). */
  const checked = (ledger: Ledger["Service"]) =>
    Ledger.of({
      ...ledger,
      transaction: (step) =>
        ledger.transaction((tx) => {
          looks++;
          return step({
            ...tx,
            append: (stream, id, entry) => {
              const row = { stream, id, metadata: {}, ...entry };
              Result.getOrThrow(host.admission.admit(row, tx));
              return tx.append(stream, id, entry);
            },
          });
        }),
    });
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
          opened = checked(ledger);
          return updates(opened);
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
    const file1 = Effect.fnUntraced(function* (local: string) {
      const request = { issuer: provider, local: EntryId.make(local) };
      const scope = {
        project,
        computer: place,
        room: "public",
        recipient: provider,
        writer: versions.old,
        sentAt: 1,
        request,
      };
      const args = { title: "Help link", body: "", criteria: ["code"] };
      const live = Context.make(Ledger, ledger).pipe(
        Context.add(
          SendDoor,
          SendDoor.of(() =>
            Result.succeed({
              project,
              computer: place,
              senders,
              gate: { check: () => Result.void },
            }),
          ),
        ),
      );
      const { filing } = yield* host
        .bind({ ...scope, senders, _tag: "file_ticket", args })
        .pipe(Effect.provideContext(live));
      return yield* filing.call({
        args,
        id: Program.DeliveryId.make(child(EntryName.make(request.issuer), request.local)),
        metadata: {
          identity: { _tag: "stamped", senders },
          tickets: { ...scope, operation: "file_ticket" },
        },
      });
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
    return { start, hold, end, file: file1, offers, looked, facts, size };
  });
  return { open };
});
const Offer = Schema.Struct({
  _tag: Schema.Literal("offered"),
  update: Schema.Struct({ ticket: Schema.Int, revision: Schema.Int }),
  step: Schema.Struct({ process: Process.Id, writer: ProgramVersion }),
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
