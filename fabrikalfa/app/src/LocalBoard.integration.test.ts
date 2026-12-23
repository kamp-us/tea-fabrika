// L1 and L6 on real files: the project's own file, the board's own file, and the start file's line `summon local as board`. The arrows of
// `sync_tickets` can't run yet, so the law carries each event over itself, by the field names the arrows use.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as pending_updates from "@kalfa/fabrika/tickets/pending_updates";
import * as local from "@kalfa/fabrika/tickets/providers/local";
import * as sync_log from "@kalfa/fabrika/tickets/sync_log";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, Ledger, LedgerMiddleware } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { SendDoor } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { prepareStartup } from "@kalfa/os/startup";
import { ProgramVersion } from "@kalfa/os/version";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Duration, Effect, FileSystem, Layer, Schema } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import {
  computer,
  database,
  mounted,
  place,
  project,
  publicationsOf,
  read,
  Target,
} from "./CI.test-support.ts";
import { bindLocal, localBoard } from "./LocalBoard.ts";
import { checkedBy, filer, until } from "./TicketSync.project.test-support.ts";
import { tracker } from "./Tracker.ts";

const hour = Duration.hours(1);
const pace = { look: Duration.millis(20), retry: hour, retryAtMost: hour, offerAtMost: 100 };
const version = (n: number) => ProgramVersion.make(String(n).padStart(64, "0"));
const programs = {
  board: { path: "tickets/providers/local", version: version(1), module: local },
  updates: { path: "tickets/pending_updates", version: version(2), module: pending_updates },
  log: { path: "tickets/sync_log", version: version(3), module: sync_log },
} as const;
type Which = keyof typeof programs;
const packed = assemble(
  "fabrika",
  Object.values(programs).map(({ path, version, module }) => ({
    path: path + ".fab.ts",
    version,
    load: Effect.succeed({ ...module, version }),
  })),
);
const startFile = [
  "from /packs/fabrika/tickets/providers use local",
  "from /packs/fabrika/tickets use pending_updates, sync_log",
  "summon local as board",
  "summon pending_updates as updates",
  "summon sync_log as log",
].join("\n");
const Applied = Schema.Struct({ update: sync_log.Update, receipt: sync_log.Receipt });

/** One project file and one board file, as they are between two lives of the project. */
const scene = Effect.gen(function* () {
  const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const file = dir + "/project.db";
  const pack = yield* packed;
  const { caller } = yield* mounted(file, pack, true);
  const senders = [caller] as const;
  // A start file's process runs in its program's own room, so the law needs the right to use the pack's room to carry an event there.
  yield* Effect.gen(function* () {
    const store = Sqlite.fromNodeSqlite(yield* database(file));
    const ledger = yield* Ledger.pipe(Effect.provide(Sqlite.layer(store)));
    const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
      Effect.provide(Identity.stamp),
      Effect.provideService(Identity.Senders, Effect.succeed(senders)),
    );
    const body = { object: "room:packs", relation: "user", subject: "human:" + caller.actsFor };
    yield* ledger.append(
      Permissions.STREAM,
      EntryId.make("use-packs"),
      stamp({ type: "Write", body, metadata: { tree: { project, sentAt: 1 } } }),
    );
  }).pipe(Effect.scoped);
  const installation = yield* prepareStartup({
    packs: [pack],
    restart: ProcessLedger.restartAfter([0]),
    changes: [],
    direct: [],
  });
  /** What the board's file holds, read on a connection of its own. */
  const board = Effect.gen(function* () {
    const { run } = Sqlite.fromNodeSqlite(yield* database(dir + "/board.db"));
    const parsed = (text: unknown): unknown => JSON.parse(String(text));
    return {
      tickets: run("SELECT * FROM tickets ORDER BY number", []).map((row) => ({
        ...row,
        content: parsed(row["content"]),
      })),
      receipts: run("SELECT * FROM receipts", []).map(({ receipt }) =>
        Schema.decodeUnknownSync(sync_log.Receipt)(parsed(receipt)),
      ),
    };
  }).pipe(Effect.scoped);

  let lives = 0;
  /** One life of the project, from here to the end of the scope. With `stop`, `local`'s host stops before it saves an answer. */
  const open = Effect.fnUntraced(function* (stop = false) {
    const host = tracker();
    const store = Sqlite.fromNodeSqlite(yield* database(dir + "/board.db"));
    const boarded = yield* localBoard(store);
    let opened: Ledger["Service"] | undefined;
    let owner: typeof Process.Id.Type | undefined;
    let stopped = false;
    const services = (raw: Ledger["Service"]) => {
      const ledger = checkedBy(host, raw);
      opened = ledger;
      const stopping = Ledger.of({
        ...ledger,
        transaction: (step) =>
          ledger
            .transaction((tx) =>
              step({
                ...tx,
                append: (...entry) => {
                  if (stop && entry[2].type === "answered") {
                    stopped = true;
                    throw new Error("stopped");
                  }
                  return tx.append(...entry);
                },
              }),
            )
            .pipe(
              Effect.exit,
              Effect.flatMap((ended) => (stopped ? Effect.never : ended)),
            ),
      });
      /** Who asks, as the project's own rows have it, and which process holds the provider's name. */
      const origin = Effect.fnUntraced(function* (id: Program.DeliveryId) {
        const process = yield* ProcessLedger.Recipient;
        const delivery = yield* ProcessLedger.currentDelivery;
        if (!process || !delivery) return yield* Effect.die("no step");
        const { name } = delivery;
        const named = Effect.fnUntraced(function* (name: string) {
          const rows = yield* read(ledger, ProcessLedger.streamOf(Process.Name.make(name)));
          return rows.map(({ body }) => body).find(Schema.is(ProcessLedger.Starting));
        });
        const writer = ProgramVersion.make((yield* named(name))!.version!);
        const provider = (yield* until("the board", named("board"), (at) => !!at))!.id;
        return { project, computer: place, process, name, delivery: id, writer, provider };
      });
      return Context.make(pending_updates.PendingUpdates, {
        contract: pending_updates.pending,
        call: (input) =>
          Effect.gen(function* () {
            const bound = yield* host.sync.bindPending(yield* origin(input.id), pace);
            return yield* bound.call(input);
          }).pipe(Effect.orDie, Effect.provideService(Ledger, ledger)),
      }).pipe(
        Context.add(sync_log.SyncLog, {
          contract: sync_log.log,
          call: (input) =>
            Effect.gen(function* () {
              const bound = yield* host.sync.bindLog(yield* origin(input.id));
              return yield* bound.call(input);
            }).pipe(Effect.orDie, Effect.provideService(Ledger, ledger)),
        }),
        Context.add(local.ApplyLocal, {
          contract: local.local,
          call: (input) =>
            Effect.gen(function* () {
              const { provider: _provider, ...from } = yield* origin(input.id);
              const publish = (_view: unknown, program: string) =>
                program === "/packs/fabrika/tickets/providers/local";
              const bound = yield* bindLocal(host.sync, boarded, from, publish);
              return yield* bound.call(input);
            }).pipe(Effect.orDie, Effect.provideService(Ledger, stopping)),
        }),
      );
    };
    const runner = yield* Node.openWith(
      {
        file,
        computer,
        senders,
        programs: [],
        startup: {
          installation,
          contracts: new Map(),
          available: () => true,
          authorize: () => true,
          grants: () => true,
          supply: () => undefined,
        },
      },
      ({ ledger, root }) =>
        Effect.sync(() => {
          owner = root;
          return services(ledger);
        }),
    );
    const ledger = opened!;
    const deploy = "life-" + ++lives;
    const reports = yield* runner.startup!.deploy({
      request: EntryId.make(deploy),
      deploy,
      source: startFile,
    });
    const at = (which: Which) => {
      const actual = reports.find(({ name }) => name === which)?.actual;
      if (!actual) throw new Error(JSON.stringify(reports));
      const { name, id } = actual;
      return { name, id };
    };
    const door = SendDoor.bound(project, place, senders);
    /** Carries one event over as an arrow does. Sent again under the same id, it is the same message. */
    const send = (which: Which, id: string, message: Schema.Json) =>
      runner
        .send(at(which), Program.DeliveryId.make(id), message)
        .pipe(Effect.provideService(SendDoor, door));
    const events = (which: Which, name: string, count: number) => {
      const { path, version } = programs[which];
      const { program } = installation.entries.get("/packs/fabrika/" + path)!;
      const seen = publicationsOf(ledger, program, version);
      return until(
        `${count} ${name} of ${which}`,
        Effect.map(seen.events(Target.make({ ...at(which), owner: owner! })), (all) =>
          all.flatMap(({ event }) => ("name" in event && event.name === name ? [event.data] : [])),
        ),
        (all) => all.length >= count,
      );
    };
    const facts = Effect.map(read(ledger, "tracker-sync/" + project), (rows) =>
      rows.map(({ type, body }) => ({ type, body })),
    );
    return {
      at,
      send,
      events,
      facts,
      file: filer(host, ledger, senders),
      stopped: until(
        "the stop",
        Effect.sync(() => stopped),
        Boolean,
      ),
    };
  });
  return { open, board };
});
const run = <A, E>(
  effect: Effect.Effect<A, E, Effect.Services<typeof scene> | import("effect").Scope.Scope>,
) =>
  effect.pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    TestClock.withLive,
  );

// Plant: write the receipt in a second transaction, after the ticket.
it.effect(
  "L1 scenario: a stop between the board's commit and the saved answer loses only the reply, and the same receipt settles the change",
  () =>
    run(
      Effect.gen(function* () {
        const { open, board } = yield* scene;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* open(true);
            yield* app.file("one");
            const [pending] = yield* app.events("updates", "pending", 1);
            yield* app.send("board", "apply-1", { _tag: "apply", data: pending! });
            yield* app.stopped;
            expect((yield* app.facts).map(({ type }) => type)).toEqual(["offered"]);
          }),
        );
        const before = yield* board;
        expect(before.tickets).toMatchObject([
          { number: 1, ticket: 1, revision: 1, content: { title: "Help link", revision: 1 } },
        ]);
        expect(before.receipts).toHaveLength(1);
        const [receipt] = before.receipts;
        const app = yield* open();
        const synced = yield* app.events("board", "synced", 1);
        expect(synced.map((data) => Schema.decodeUnknownSync(Applied)(data).receipt)).toEqual([
          receipt,
        ]);
        yield* app.send("log", "confirm-1", { _tag: "confirm", data: synced[0]! });
        expect(yield* app.events("log", "confirmed", 1)).toEqual([{ ticket: 1, revision: 1 }]);
        expect(yield* app.facts).toMatchObject([
          { type: "offered" },
          { type: "answered", body: { outcome: { _tag: "applied", receipt } } },
          { type: "confirmed", body: { receipt } },
        ]);
        expect(yield* board).toEqual(before);
      }),
    ),
  60_000,
);

// Plant: keep the receipts in memory.
it.effect(
  "L6 scenario: `summon local as board` keeps its process and its receipts when the project closes and opens again",
  () =>
    run(
      Effect.gen(function* () {
        const { open, board } = yield* scene;
        const first = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* open();
            yield* app.file("one");
            const [pending] = yield* app.events("updates", "pending", 1);
            yield* app.send("board", "apply-1", { _tag: "apply", data: pending! });
            const [synced] = yield* app.events("board", "synced", 1);
            return { pending: pending!, synced, at: app.at("board") };
          }),
        );
        const before = yield* board;
        expect(before.receipts).toEqual([Schema.decodeUnknownSync(Applied)(first.synced).receipt]);
        const app = yield* open();
        expect(app.at("board")).toEqual(first.at);
        // The update comes again, as when the first answer never arrived.
        yield* app.send("board", "apply-2", { _tag: "apply", data: first.pending });
        expect(yield* app.events("board", "synced", 2)).toEqual([first.synced, first.synced]);
        expect(yield* board).toEqual(before);
      }),
    ),
  60_000,
);
